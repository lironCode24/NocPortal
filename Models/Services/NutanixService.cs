// file: Services/NutanixSyncService.cs
using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

/// <summary>
/// Background service שמסנכרן שרתים מ-Nutanix ו-OpenShift
/// רץ כל 60 שניות ומעדכן את servers_data.json
/// </summary>
public class NutanixSyncService : BackgroundService
{
    private readonly ILogger<NutanixSyncService> _logger;
    private readonly SecretsService _secrets;
    private readonly string _jsonStorePath =
        PortalPaths.UnderFiles(@"servers_data.json");
    private static readonly object _fileLock = new object();
    private readonly TimeSpan _syncInterval = TimeSpan.FromSeconds(60);

    public NutanixSyncService(
        ILogger<NutanixSyncService> logger,
        SecretsService secrets)
    {
        _logger  = logger;
        _secrets = secrets;
    }

    protected override async Task ExecuteAsync(
        CancellationToken stoppingToken)
    {
        _logger.LogInformation("NutanixSyncService started");

        // ── ממתין 10 שניות בהפעלה ראשונה ────────────────────
        await Task.Delay(TimeSpan.FromSeconds(10), stoppingToken);

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await SyncAllSourcesAsync();
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "NutanixSyncService error");
            }

            await Task.Delay(_syncInterval, stoppingToken);
        }
    }

    // ════════════════════════════════════════════════════════
    // סנכרן את כל המקורות
    // ════════════════════════════════════════════════════════
    private async Task SyncAllSourcesAsync()
    {
        var allApiVms = new List<ApiVmInfo>();

        // עקוב אילו מקורות הצליחו לרוץ
        // רק מקורות שהצליחו ישמשו לסימון "נמחק"
        var successfulSources = new HashSet<string>(
            StringComparer.OrdinalIgnoreCase);

        // ── שלב 1: קרא מ-Nutanix A ──────────────────────────
        try
        {
            var nutanixAVms = await FetchNutanixVmsAsync(
                url:      _secrets.NutanixAUrl,
                username: _secrets.NutanixUsername,
                password: _secrets.NutanixPassword,
                source:   "nutanix-a",
                site:     "Nutanix RG");

            allApiVms.AddRange(nutanixAVms);
            successfulSources.Add("nutanix-a");
            _logger.LogInformation(
                "Nutanix-A: {Count} VMs", nutanixAVms.Count);
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Nutanix-A failed: {Msg}", ex.Message);
        }

        // ── שלב 2: קרא מ-Nutanix B ──────────────────────────
        try
        {
            var nutanixBVms = await FetchNutanixVmsAsync(
                url:      _secrets.NutanixBUrl,
                username: _secrets.NutanixUsername,
                password: _secrets.NutanixPassword,
                source:   "nutanix-b",
                site:     "Nutanix DR");

            allApiVms.AddRange(nutanixBVms);
            successfulSources.Add("nutanix-b");
            _logger.LogInformation(
                "Nutanix-B: {Count} VMs", nutanixBVms.Count);
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Nutanix-B failed: {Msg}", ex.Message);
        }

        _logger.LogInformation(
            "Nutanix returned {Count} allApiVms. Sample: {Sample}",
            allApiVms.Count,
            JsonSerializer.Serialize(
                allApiVms.Take(3),
                new JsonSerializerOptions { WriteIndented = true }));

        // ── שלב 3: קרא מ-OpenShift ──────────────────────────
        try
        {
            var osVms = await FetchOpenShiftVmsAsync(
                url:    _secrets.OpenShiftUrl,
                token:  _secrets.OpenShiftToken,
                ns:     "cl-lnx-np",
                source: "openshift",
                site:   "OpenShift");

            allApiVms.AddRange(osVms);
            successfulSources.Add("openshift");
            _logger.LogInformation(
                "OpenShift: {Count} VMs", osVms.Count);

            _logger.LogInformation(
                "OpenShift returned {Count} osVms. Sample: {Sample}",
                osVms.Count,
                JsonSerializer.Serialize(osVms.Take(3)));
        }
        catch (Exception ex)
        {
            _logger.LogWarning("OpenShift failed: {Msg}", ex.Message);
        }

        if (allApiVms.Count == 0)
        {
            _logger.LogWarning("No VMs fetched from any API");
            return;
        }

        // ── שלב 4: מזג עם JSON קיים ─────────────────────────
        //מעביר גם את רשימת המקורות שהצליחו
        MergeWithExistingServers(allApiVms, successfulSources);
    }

    // ════════════════════════════════════════════════════════
    // קרא VMs מ-Nutanix Prism Central (via /groups endpoint)
    // ════════════════════════════════════════════════════════
    private async Task<List<ApiVmInfo>> FetchNutanixVmsAsync(
        string url,
        string username,
        string password,
        string source,
        string site)
    {
        var result = new List<ApiVmInfo>();

        var handler = new HttpClientHandler
        {
            // ── שרת פנימי - דלג על SSL ──────────────────────
            ServerCertificateCustomValidationCallback = (_, _, _, _) => true
        };

        using var client = new HttpClient(handler)
        {
            Timeout = TimeSpan.FromSeconds(30)
        };

        // ── Basic Auth ────────────────────────────────────────
        var cred = Convert.ToBase64String(
            Encoding.UTF8.GetBytes($"{username}:{password}"));

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Basic", cred);

        client.DefaultRequestHeaders.Accept.Add(
            new MediaTypeWithQualityHeaderValue("application/json"));

        const int pageSize = 500;
        int offset = 0;

        while (true)
        {
            // ── בקשה במבנה החדש: /groups endpoint ────────────────
            var body = JsonSerializer.Serialize(new
            {
                entity_type = "vm",
                group_member_offset = offset,
                group_member_count = pageSize,
                group_member_attributes = new object[]
                {
                    new { attribute = "vm_name" },
                    new { attribute = "power_state" },
                    new { attribute = "cluster_name" },
                    new { attribute = "categories" },
                    new { attribute = "ip_addresses" }
                }
            });

            var response = await client.PostAsync(
                $"{url.TrimEnd('/')}/api/nutanix/v3/groups",
                new StringContent(body, Encoding.UTF8, "application/json"));

            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning(
                    "Nutanix {Source} returned {Code}",
                    source,
                    (int)response.StatusCode);
                break;
            }

            var content = await response.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(content);

            if (!doc.RootElement.TryGetProperty("group_results", out var groupResults) ||
                groupResults.GetArrayLength() == 0)
                break;

            var firstGroup = groupResults[0];

            if (!firstGroup.TryGetProperty("entity_results", out var entityResults))
                break;

            int currentPageCount = 0;

            foreach (var vm in entityResults.EnumerateArray())
            {
                currentPageCount++;

                try
                {
                    if (!vm.TryGetProperty("data", out var dataArray))
                        continue;

                    string vmName      = "";
                    string powerState  = "";
                    string clusterName = "";
                    string productCode = "";
                    string ipAddress   = "";

                    foreach (var item in dataArray.EnumerateArray())
                    {
                        if (!item.TryGetProperty("name", out var nameProp))
                            continue;

                        var attrName = nameProp.GetString() ?? "";

                        if (!item.TryGetProperty("values", out var valuesOuter) ||
                            valuesOuter.GetArrayLength() == 0)
                            continue;

                        var firstValue = valuesOuter[0];

                        if (!firstValue.TryGetProperty("values", out var valuesInner) ||
                            valuesInner.GetArrayLength() == 0)
                            continue;

                        switch (attrName)
                        {
                            case "vm_name":
                                vmName = valuesInner[0].GetString() ?? "";
                                break;

                            case "power_state":
                                powerState = valuesInner[0].GetString() ?? "";
                                break;

                            case "cluster_name":
                                clusterName = valuesInner[0].GetString() ?? "";
                                break;

                            case "ip_addresses":
                                var ipList = new List<string>();
                                foreach (var ipVal in valuesInner.EnumerateArray())
                                {
                                    var ipStr = ipVal.GetString() ?? "";
                                    if (!string.IsNullOrEmpty(ipStr))
                                        ipList.Add(ipStr);
                                }
                                ipAddress = string.Join("|", ipList);
                                break;

                            case "categories":
                                foreach (var catVal in valuesInner.EnumerateArray())
                                {
                                    var catStr = catVal.GetString() ?? "";
                                    if (catStr.StartsWith("Product Code:"))
                                    {
                                        productCode = catStr
                                            .Replace("Product Code:", "")
                                            .Trim();
                                    }
                                }
                                break;
                        }
                    }

                    if (string.IsNullOrWhiteSpace(vmName))
                        continue;

                    // מיפוי נכון של סטטוס Nutanix
                    // Nutanix מחזיר "ON" / "OFF" - ממפים ל"דולק" / "כבוי"
                    var vmStatus = powerState.ToUpperInvariant() switch
                    {
                        "ON"  => "דולק",
                        "OFF" => "כבוי",
                        _     => powerState // ערכים לא מוכרים - שמור כמו שהם
                    };

                    result.Add(new ApiVmInfo
                    {
                        Name        = vmName,
                        Status      = vmStatus,
                        ProductCode = productCode,
                        IpAddress   = ipAddress,
                        Source      = source,
                        Site        = site
                    });

                    _logger.LogDebug(
                        "VM parsed: Name={Name}, IP={IP}, ProductCode={Code}, Power={Power}",
                        vmName, ipAddress, productCode, powerState);
                }
                catch (Exception ex)
                {
                    _logger.LogDebug("Parse VM error: {Msg}", ex.Message);
                }
            }

            // אם חזרו פחות מ-500 רשומות - הגענו לסוף
            if (currentPageCount < pageSize)
                break;

            offset += pageSize;
        }

        return result;
    }

    // ════════════════════════════════════════════════════════
    // קרא VMs מ-OpenShift KubeVirt
    // ════════════════════════════════════════════════════════
    private async Task<List<ApiVmInfo>> FetchOpenShiftVmsAsync(
        string url,
        string token,
        string ns,
        string source,
        string site)
    {
        var result = new List<ApiVmInfo>();

        var handler = new HttpClientHandler
        {
            ServerCertificateCustomValidationCallback = (_, _, _, _) => true
        };

        using var client = new HttpClient(handler)
        {
            Timeout = TimeSpan.FromSeconds(30)
        };

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);
        client.DefaultRequestHeaders.Accept.Add(
            new MediaTypeWithQualityHeaderValue("application/json"));

        var apiUrl = $"{url.TrimEnd('/')}/apis/kubevirt.io/v1" +
                     $"/namespaces/{ns}/virtualmachines";

        var response = await client.GetAsync(apiUrl);

        if (!response.IsSuccessStatusCode)
        {
            _logger.LogWarning(
                "OpenShift returned {Code}",
                (int)response.StatusCode);
            return result;
        }

        var content = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(content);

        if (!doc.RootElement.TryGetProperty("items", out var items))
            return result;

        foreach (var vm in items.EnumerateArray())
        {
            try
            {
                var meta = vm.GetProperty("metadata");
                var name = meta.GetProperty("name").GetString() ?? "";
                if (string.IsNullOrWhiteSpace(name)) continue;

                // ── סטטוס הפעלה ─────────────────────────────────
                var printableStatus = "";
                if (vm.TryGetProperty("status", out var st) &&
                    st.TryGetProperty("printableStatus", out var ps))
                    printableStatus = ps.GetString() ?? "";

                // מיפוי נכון של סטטוס OpenShift
                // OpenShift מחזיר Running/Stopped/etc - ממפים ל"דולק" / "כבוי"
                var vmStatus = printableStatus.ToUpperInvariant() switch
                {
                    "RUNNING"  => "דולק",
                    "STOPPED"  => "כבוי",
                    "STOPPING" => "כבוי",
                    "STARTING" => "דולק",
                    _          => printableStatus // ערכים לא מוכרים - שמור כמו שהם
                };

                var productCode = "";
                if (meta.TryGetProperty("labels", out var labels) &&
                    labels.TryGetProperty("product-code", out var pc))
                {
                    productCode = pc.GetString() ?? "";
                }

                result.Add(new ApiVmInfo
                {
                    Name        = name,
                    Status      = vmStatus,
                    IpAddress   = "",
                    ProductCode = productCode,
                    Source      = source,
                    Site        = site
                });
            }
            catch (Exception ex)
            {
                _logger.LogDebug("Parse VM error: {Msg}", ex.Message);
            }
        }

        return result;
    }

    // ════════════════════════════════════════════════════════
    // מזג נתוני API עם JSON קיים
    // מקבל successfulSources - רק מקורות שהצליחו
    //           ישמשו לסימון שרתים שנעלמו כ"נמחק"
    // ════════════════════════════════════════════════════════
    private void MergeWithExistingServers(
        List<ApiVmInfo> apiVms,
        HashSet<string> successfulSources) 
    {
        lock (_fileLock)
        {
            // ── טען JSON קיים ────────────────────────────────────
            var servers = new List<ServerRecord>();
            if (System.IO.File.Exists(_jsonStorePath))
            {
                var json = System.IO.File.ReadAllText(
                    _jsonStorePath, Encoding.UTF8);
                servers = JsonSerializer
                    .Deserialize<List<ServerRecord>>(json)
                    ?? new List<ServerRecord>();
            }

            // ── בנה מפה: name (lower) → index ───────────────────
            var serverMap = new Dictionary<string, int>(
                StringComparer.OrdinalIgnoreCase);

            for (int i = 0; i < servers.Count; i++)
            {
                var key = (servers[i].Name ?? "").ToLowerInvariant();
                if (!serverMap.ContainsKey(key))
                    serverMap[key] = i;
            }

            // בנה Set לפי מקור - כך נדע אילו שמות
            //           קיימים בכל מקור שהצליח לרוץ
            // מבנה: source → HashSet<vmName (lower)>
            var apiNamesBySource = new Dictionary<string,
                HashSet<string>>(StringComparer.OrdinalIgnoreCase);

            foreach (var vm in apiVms)
            {
                if (!apiNamesBySource.ContainsKey(vm.Source))
                    apiNamesBySource[vm.Source] =
                        new HashSet<string>(StringComparer.OrdinalIgnoreCase);

                apiNamesBySource[vm.Source].Add(
                    vm.Name.ToLowerInvariant());
            }

            bool changed  = false;
            var  syncTime = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");

            // ── עדכן / הוסף שרתים מה-API ─────────────────────────
            foreach (var vm in apiVms)
            {
                var key = vm.Name.ToLowerInvariant();

                if (serverMap.TryGetValue(key, out int idx))
                {
                    var srv = servers[idx];
                    // ── עדכן תמיד שדות שמגיעים מה-API ────────────────────────
                    bool changed_local = false;

                    //עדכן ShutdownStatus מה-API (דולק / כבוי)
                    // שים לב: לא נדרוס "נמחק" אם השרת חזר מה-API
                    if (srv.ShutdownStatus != vm.Status)
                    {
                        srv.ShutdownStatus = vm.Status;
                        changed_local = true;
                    }

                    // עדכן Site
                    if (srv.Site != vm.Site)
                    {
                        srv.Site = vm.Site;
                        changed_local = true;
                    }

                    // עדכן ApiSource
                    if (srv.ApiSource != vm.Source)
                    {
                        srv.ApiSource = vm.Source;
                        changed_local = true;
                    }

                    // עדכן IP
                    if (!string.IsNullOrWhiteSpace(vm.IpAddress) &&
                        srv.ScannedVia != vm.IpAddress)
                    {
                        srv.ScannedVia = vm.IpAddress;
                        if (string.IsNullOrWhiteSpace(srv.PrimaryIP))
                            srv.PrimaryIP = vm.IpAddress.Split('|')[0].Trim();
                        changed_local = true;
                    }

                    // עדכן CatalogNumber
                    if (!string.IsNullOrWhiteSpace(vm.ProductCode) &&
                        srv.CatalogNumber != vm.ProductCode &&
                        (srv.CatalogNumber?.Length ?? 0) < 2)
                    {
                        srv.CatalogNumber = vm.ProductCode;
                        changed_local = true;
                    }

                    srv.LastApiSync = syncTime;
                    changed = true; // תמיד נשמור - LastApiSync השתנה
                }
                else
                {
                    // ── שרת חדש מה-API - הוסף ────────────────────
                    var newServer = new ServerRecord
                    {
                        Id             = $"srv_{Guid.NewGuid():N}",
                        Name           = vm.Name,
                        ShutdownStatus = vm.Status,  // דולק / כבוי
                        Site           = vm.Site,
                        ApiSource      = vm.Source,
                        ScannedVia     = vm.IpAddress,
                        CatalogNumber  = vm.ProductCode,
                        IsVirtual      = "TRUE",
                        LastApiSync    = syncTime,
                        ImportedAt     = syncTime,
                        HasMappingData = false
                    };

                    servers.Add(newServer);
                    serverMap[key] = servers.Count - 1;
                    changed = true;

                    _logger.LogInformation(
                        "New VM from API: {Name} ({Source})",
                        vm.Name, vm.Source);
                }
            }

            // ── סמן שרתים שנעלמו כ"נמחק" ─────────────────────────
            //תיקון מרכזי: שרת יסומן "נמחק" רק אם:
            //    1. יש לו ApiSource מוגדר (הגיע מ-API בעבר)
            //    2. המקור שלו הצליח לרוץ בסבב הנוכחי (successfulSources)
            //    3. השרת לא הופיע בתשובה מאותו מקור
            foreach (var srv in servers)
            {
                // דלג על שרתים שלא הגיעו מ-API
                if (string.IsNullOrEmpty(srv.ApiSource))
                    continue;

                //דלג אם המקור של השרת לא הצליח לרוץ הפעם
                // (לא נדע אם השרת נמחק או שהמקור פשוט נכשל)
                if (!successfulSources.Contains(srv.ApiSource))
                    continue;

                var key = (srv.Name ?? "").ToLowerInvariant();

                //בדוק רק מול רשימת השמות של אותו מקור ספציפי
                bool existsInSource =
                    apiNamesBySource.TryGetValue(srv.ApiSource, out var namesInSource)
                    && namesInSource.Contains(key);

                // אם השרת לא מופיע במקור שלו (שהצליח לרוץ) - סמן כנמחק
                if (!existsInSource && srv.ShutdownStatus != "נמחק")
                {
                    srv.ShutdownStatus = "נמחק";
                    srv.LastApiSync    = syncTime;
                    changed            = true;

                    _logger.LogInformation(
                        "VM marked as deleted: {Name} (source: {Source})",
                        srv.Name, srv.ApiSource);
                }
            }

            // ── שמור אם היו שינויים ──────────────────────────────
            if (changed)
            {
                var updatedJson = JsonSerializer.Serialize(
                    servers,
                    new JsonSerializerOptions { WriteIndented = true });

                System.IO.File.WriteAllText(
                    _jsonStorePath, updatedJson, Encoding.UTF8);

                _logger.LogInformation(
                    "Sync complete: {Total} servers total",
                    servers.Count);
            }
        }
    }
}

// ─── מודל VM מה-API ──────────────────────────────────────────
public class ApiVmInfo
{
    public string Name { get; set; } = "";
    public string Status { get; set; } = "";
    public string IpAddress { get; set; } = "";
    public string Source { get; set; } = "";
    public string Site { get; set; } = ""; // nutanix-a / nutanix-b / openshift
    public string ProductCode { get; set; } = ""; // Main / DR / K8S
}

using Microsoft.AspNetCore.Mvc;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using System.Drawing;
using System.Text.RegularExpressions;
using System.Net.Http;
using System.Text;
using NocPortal.Models;
using NocPortal.Services; 


public class DataCenterController : Controller
{
    // שימוש בנתיב יחסי או בהגדרה מקובץ תצורה
    private readonly string _excelFilePathRG = PortalPaths.UnderFiles(@"DataCenter\תיעוד ציודים בחדרי שרתים - רמת גן.xlsx");
    private readonly string _excelFilePathPT = PortalPaths.UnderFiles(@"DataCenter\תיעוד ציודים בחדר שרתים - פתח תקווה.xlsx");
    // הוספת שדות חדשים לניהול קאש
    private readonly string _cacheFolderPath = PortalPaths.UnderFiles(@"dataCenterCache");
    private readonly string _connectionsFolderPath;

    // ─── נתיב קובץ הרשאות ───
    private readonly string _permissionsPath =
        PortalPaths.UnderFiles(@"datacenter_permissions.json");

    private static readonly object _permLock = new object();

    private readonly IHttpClientFactory _httpClientFactory;
    private readonly string _proxyUrl = "http://10.10.111.209:8080";
    private readonly SecretsService _secrets;

    private string _helixAccessKey       => _secrets.HelixAccessKey;
    private string _helixAccessSecretKey => _secrets.HelixAccessSecret;
    private string _helixTenantId        => _secrets.HelixTenantId;
    private string _helixApiBaseUrl      => _secrets.HelixBaseUrl;
    private readonly UserService _userService;
    private readonly RoomLayoutService _roomLayouts; 

    private readonly string _scrapFolderPath;
    private readonly string _metricsCacheFolderPath;

    private static string _jwtToken;
    private static DateTime _tokenExpiry = DateTime.MinValue;
    
    public DataCenterController(IHttpClientFactory httpClientFactory,
    SecretsService secrets, UserService userService, RoomLayoutService roomLayouts)
    {
        _httpClientFactory = httpClientFactory;
        _secrets            = secrets;
        _roomLayouts        = roomLayouts;
        _connectionsFolderPath = Path.Combine(_cacheFolderPath, "connections");
        _metricsCacheFolderPath = Path.Combine(_cacheFolderPath, "metricsCache");
        // וודא שהתיקיות קיימות

        Directory.CreateDirectory(_cacheFolderPath);
        Directory.CreateDirectory(_connectionsFolderPath);
        Directory.CreateDirectory(_metricsCacheFolderPath); 
        _scrapFolderPath = Path.Combine(_cacheFolderPath, "scrap");
        Directory.CreateDirectory(_scrapFolderPath);
        _userService   = userService;
    }
    
    private async Task EnsureValidToken()
    {
        // בדוק אם הטוקן תקף
        if (!string.IsNullOrEmpty(_jwtToken) && _tokenExpiry > DateTime.UtcNow)
        {
            return;
        }
        
        var client = CreateHttpClient();
        
        // Step 1: Get Refresh Token
        var loginBody = new
        {
            access_key = _helixAccessKey,
            access_secret_key = _helixAccessSecretKey
        };
        
        var loginContent = new StringContent(
            JsonSerializer.Serialize(loginBody),
            Encoding.UTF8,
            "application/json");
            
        var loginResponse = await client.PostAsync($"{_helixApiBaseUrl }/ims/api/v1/access_keys/login", loginContent);
        loginResponse.EnsureSuccessStatusCode();
        
        var loginResponseContent = await loginResponse.Content.ReadAsStringAsync();
        var loginData = JsonSerializer.Deserialize<JsonElement>(loginResponseContent);
        var refreshToken = loginData.GetProperty("token").GetString();
        
        // Step 2: Get JWT Token
        var tokenBody = new
        {
            token = refreshToken
        };
        
        var tokenContent = new StringContent(
            JsonSerializer.Serialize(tokenBody),
            Encoding.UTF8,
            "application/json");
            
        var tokenResponse = await client.PostAsync($"{_helixApiBaseUrl }/ims/api/v1/auth/tokens", tokenContent);
        tokenResponse.EnsureSuccessStatusCode();
        
        var tokenResponseContent = await tokenResponse.Content.ReadAsStringAsync();
        var tokenData = JsonSerializer.Deserialize<JsonElement>(tokenResponseContent);
        _jwtToken = tokenData.GetProperty("json_web_token").GetString();
        
        // הגדר תפוגה של הטוקן (10 דקות)
        _tokenExpiry = DateTime.UtcNow.AddMinutes(10);
    }

    private HttpClient CreateHttpClient()
    {
        // השתמש ב-HttpClientFactory במקום ליצור HttpClient חדש
        var client = _httpClientFactory.CreateClient("HelixClient");
        
        // הגדר את הפרוקסי
        var handler = new HttpClientHandler
        {
            Proxy = new System.Net.WebProxy(_proxyUrl),
            UseProxy = true,
            ServerCertificateCustomValidationCallback = (sender, cert, chain, sslPolicyErrors) => true
        };
        
        client = new HttpClient(handler);
        client.DefaultRequestHeaders.Add("Accept", "application/json");
        
        return client;
    }

    [HttpGet]
    public IActionResult GetRacksData(
        string dataCenterType, bool forceRefresh = false)
    {
        try
        {
            // *** forceRefresh = מחק קאש וטען מאקסל מחדש ***
                if (forceRefresh)
                {
                    string cacheFilePath = DataCenterCacheFilePath(dataCenterType);

                if (System.IO.File.Exists(cacheFilePath))
                {
                    System.IO.File.Delete(cacheFilePath);
                    System.Diagnostics.Debug.WriteLine(
                        $"[Cache] Force refresh: deleted cache for {dataCenterType}");
                }
            }

            var racksData = LoadRacksDataFromExcel(dataCenterType);
            return Ok(new { success = true, racksData });
        }
        catch (FileNotFoundException ex)
        {
            return BadRequest(new { 
                success = false, 
                error = $"Excel file not found: {ex.Message}" 
            });
        }
        catch (UnauthorizedAccessException ex)
        {
            return BadRequest(new { 
                success = false, 
                error = $"Access denied to file: {ex.Message}" 
            });
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine(
                $"[Cache] Error in GetRacksData: {ex}");
            return BadRequest(new { 
                success = false, 
                error = $"Error loading data: {ex.Message}" 
            });
        }
    }

    [HttpGet]
    public IActionResult GetRackDetails(string rackId, string dataCenterType)
    {
        try
        {
            var racksData = LoadRacksDataFromExcel(dataCenterType);
            
            if (racksData.TryGetValue(rackId, out var rackData))
            {
                return Ok(new { success = true, rackData });
            }
            
            return NotFound(new { success = false, error = $"Rack {rackId} not found" });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    [HttpPost]
    public IActionResult ClearCache(string dataCenterType)
    {
        try
        {
            if (string.IsNullOrEmpty(dataCenterType))
            {
                if (Directory.Exists(_cacheFolderPath))
                {
                    foreach (var file in Directory.GetFiles(
                        _cacheFolderPath, "datacenter_*_cache.json"))
                    {
                        System.IO.File.Delete(file);
                        System.Diagnostics.Debug.WriteLine(
                            $"[Cache] Deleted: {file}");
                    }
                }
            }
            else
            {
                string cacheFilePath = DataCenterCacheFilePath(dataCenterType);

                if (System.IO.File.Exists(cacheFilePath))
                {
                    System.IO.File.Delete(cacheFilePath);
                    System.Diagnostics.Debug.WriteLine(
                        $"[Cache] Deleted cache for {dataCenterType}");
                }
            }

            return Ok(new { success = true, message = "Cache cleared successfully" });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    [HttpGet]
    public IActionResult CheckSourceFilesModified(string dataCenterType)
    {
        try
        {
            string excelFilePath = dataCenterType == "RG" ? _excelFilePathRG : _excelFilePathPT;
            string cacheFilePath = Path.Combine(_cacheFolderPath, $"datacenter_{dataCenterType}_cache.json");
            
            if (!System.IO.File.Exists(excelFilePath))
            {
                return Ok(new { hasChanges = false, error = "קובץ המקור לא נמצא" });
            }
            
            // אם קובץ הקאש לא קיים, נחזיר false כדי לא להציג את כפתור הרענון
            // זה יגרום לטעינה רגילה של הנתונים בפעם הראשונה
            if (!System.IO.File.Exists(cacheFilePath))
            {
                return Ok(new { hasChanges = false });
            }
            
            // בדיקת תאריך עדכון אחרון של הקבצים
            var excelFileInfo = new FileInfo(excelFilePath);
            var cacheFileInfo = new FileInfo(cacheFilePath);
            
            // אם קובץ המקור עודכן אחרי קובץ המטמון, יש שינויים
            bool hasChanges = excelFileInfo.LastWriteTime > cacheFileInfo.LastWriteTime;
            
            return Ok(new { hasChanges });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

   // שיפור חישוב גודל היחידה עם התחשבות במסגרות ובצבעים
    int CalculateEquipmentSize(dynamic worksheet, int currentRow, int currentCol, int rowCount)
    {
        // קבל את מספר היחידה הנוכחי
        dynamic currentPositionCell = worksheet.Cells[currentRow, 1];
        double currentPosition = 0;
        
        if (currentPositionCell?.Value == null || 
            !double.TryParse(currentPositionCell.Value.ToString(), 
                out currentPosition))
        {
            return 1;
        }

        string currentEquipment = 
            worksheet.Cells[currentRow, currentCol]?.Value?.ToString() ?? "";
        
        // קבל צבע רקע של התא הנוכחי
        System.Drawing.Color currentColor;
        try
        {
            dynamic interior = worksheet.Cells[currentRow, currentCol].Interior;
            currentColor = System.Drawing.ColorTranslator.FromOle(
                Convert.ToInt32(interior.Color));
        }
        catch
        {
            currentColor = System.Drawing.Color.White;
        }

        int equipmentSize = 1;

        for (int nextRow = currentRow + 1; nextRow <= rowCount; nextRow++)
        {
            dynamic nextCell = worksheet.Cells[nextRow, currentCol];
            string nextValue = nextCell?.Value?.ToString() ?? "";

            // קבל מספר U של השורה הבאה
            dynamic nextPositionCell = worksheet.Cells[nextRow, 1];
            double nextPosition = 0;
            
            if (nextPositionCell?.Value == null || 
                !double.TryParse(nextPositionCell.Value.ToString(), 
                    out nextPosition))
            {
                break; // אין מספר U - עצור
            }

            // בדוק שהשורות עוקבות (U יורד ב-1 בכל פעם)
            if (Math.Abs(currentPosition - nextPosition) > 
                (nextRow - currentRow) + 0.5)
            {
                break; // קפיצה בU - לא המשך של אותו ציוד
            }

            System.Drawing.Color nextColor;
            try
            {
                dynamic nextInterior = 
                    worksheet.Cells[nextRow, currentCol].Interior;
                nextColor = System.Drawing.ColorTranslator.FromOle(
                    Convert.ToInt32(nextInterior.Color));
            }
            catch
            {
                nextColor = System.Drawing.Color.White;
            }

            bool isSameEquipment = false;

            // *** הוסר: תנאי 1 של איחוד לפי שם זהה ***
            // שם זהה = ציוד נפרד עם אותו שם, לא המשך של אותו ציוד

            // תנאי 1: תא ריק עם אותו צבע (לא לבן)
            if (string.IsNullOrWhiteSpace(nextValue) && 
                    currentColor.ToArgb() == nextColor.ToArgb() &&
                    currentColor.ToArgb() != 
                        System.Drawing.Color.White.ToArgb() &&
                    currentColor.ToArgb() != 
                        System.Drawing.Color.FromArgb(255,255,255).ToArgb())
            {
                isSameEquipment = true;
            }
            // תנאי 2: מסגרת משותפת
            else if (HasSameBorder(worksheet, currentRow, nextRow, currentCol))
            {
                isSameEquipment = true;
            }

            if (isSameEquipment)
            {
                int calculatedSize = 
                    (int)Math.Abs(currentPosition - nextPosition) + 1;
                equipmentSize = Math.Max(equipmentSize, calculatedSize);
            }
            else
            {
                break;
            }
        }

        return equipmentSize;
    }

    // פונקציה חדשה לבדיקת מסגרות משותפות
    private bool HasSameBorder(dynamic worksheet, int row1, int row2, int col)
    {
        try
        {
            // בדוק אם יש מסגרת שחורה בשני התאים
            dynamic cell1Border = worksheet.Cells[row1, col].Borders;
            dynamic cell2Border = worksheet.Cells[row2, col].Borders;
            
            // בדוק אם המסגרת התחתונה של התא העליון שחורה
            bool hasBottomBorder = (int)cell1Border[9].LineStyle > 0 && (int)cell1Border[9].Color == 0; // 9 = xlEdgeBottom
            
            // בדוק אם המסגרת העליונה של התא התחתון שחורה
            bool hasTopBorder = (int)cell2Border[8].LineStyle > 0 && (int)cell2Border[8].Color == 0; // 8 = xlEdgeTop
            
            // אם אין מסגרת בין התאים, הם כנראה שייכים לאותו ציוד
            return !hasBottomBorder && !hasTopBorder;
        }
        catch
        {
            // במקרה של שגיאה, נניח שאין מסגרת משותפת
            return false;
        }
    }

    private Dictionary<string, List<object>> LoadRacksDataFromExcel(
    string dataCenterType)
    {
        try
        {
            string cacheFilePath = DataCenterCacheFilePath(dataCenterType);

            // *** אם קובץ הקאש קיים - תמיד תטען ממנו, ללא בדיקת תוקף ***
            if (System.IO.File.Exists(cacheFilePath))
            {
                try
                {
                    string jsonData = System.IO.File.ReadAllText(cacheFilePath);
                    var cachedData = JsonSerializer
                        .Deserialize<Dictionary<string, List<object>>>(jsonData);

                    if (cachedData != null)
                    {
                        System.Diagnostics.Debug.WriteLine(
                            $"[Cache] Loaded {dataCenterType} from cache " +
                            $"({cachedData.Count} racks)");
                        return cachedData;
                    }
                }
                catch (Exception ex)
                {
                    System.Diagnostics.Debug.WriteLine(
                        $"[Cache] Error reading cache, " +
                        $"will reload from Excel: {ex.Message}");
                    // אם הקובץ פגום - נמשיך לטעינה מאקסל
                }
            }

            // *** הקאש לא קיים או פגום - טען מאקסל ושמור ***
            System.Diagnostics.Debug.WriteLine(
                $"[Cache] No cache found for {dataCenterType}, " +
                $"loading from Excel...");

            var racksData = LoadRacksDataFromExcelDirectly(dataCenterType);

            // שמור לקאש
            try
            {
                Directory.CreateDirectory(_cacheFolderPath);
                string json = JsonSerializer.Serialize(racksData);
                string tmp  = cacheFilePath + ".tmp";
                System.IO.File.WriteAllText(tmp, json);
                System.IO.File.Move(tmp, cacheFilePath, overwrite: true);

                System.Diagnostics.Debug.WriteLine(
                    $"[Cache] Saved {dataCenterType} to cache " +
                    $"({racksData.Count} racks)");
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine(
                    $"[Cache] Error writing cache: {ex.Message}");
            }

            return racksData;
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine(
                $"[Cache] Error in LoadRacksDataFromExcel: {ex}");
            throw;
        }
    }

    private string DataCenterCacheFilePath(string dataCenterType)
    {
        var invalid = Path.GetInvalidFileNameChars();
        var safe = new string((dataCenterType ?? "unknown")
            .Select(ch => invalid.Contains(ch) ? '_' : ch)
            .ToArray());
        if (string.IsNullOrWhiteSpace(safe))
            safe = "unknown";
        return Path.Combine(_cacheFolderPath, $"datacenter_{safe}_cache.json");
    }

    private Dictionary<string, List<object>> LoadRacksDataFromExcelDirectly(string dataCenterType)
    {
        var racksData = new Dictionary<string, List<object>>();
        if (!string.IsNullOrEmpty(dataCenterType) &&
            dataCenterType.StartsWith("layout:", StringComparison.OrdinalIgnoreCase))
        {
            return racksData;
        }

        string excelFilePath = dataCenterType == "RG" ? _excelFilePathRG : _excelFilePathPT;
        
        if (!System.IO.File.Exists(excelFilePath))
        {
            throw new FileNotFoundException($"קובץ Excel לא נמצא: {excelFilePath}");
        }

        OfficeInteropHelper helper = null;
        try
        {
            helper = new OfficeInteropHelper(OfficeInteropHelper.OfficeApplication.Excel);
            var workbook = helper.OpenWorkbook(excelFilePath);
            
            // בחירת הגיליון המתאים לפי סוג חדר השרתים
            string sheetName = dataCenterType == "RG" ? "RMG A+B" : "PT";
            var worksheet = helper.GetWorksheet(sheetName);

            // קבלת טווח הנתונים
            dynamic usedRange = worksheet.UsedRange;
            int rowCount = usedRange.Rows.Count;
            int colCount = usedRange.Columns.Count;

            // מערך לשמירת שמות העמודות
            var columnNames = new Dictionary<int, string>();
            
            // קריאת שמות העמודות מהשורה הראשונה
            for (int col = 1; col <= colCount; col++)
            {
                dynamic cell = worksheet.Cells[1, col];
                if (cell != null && cell.Value != null)
                {
                    columnNames[col] = cell.Value.ToString();
                }
            }

            // עיבוד הנתונים מהאקסל - שינוי באופן זיהוי מזהי הארונות
            for (int col = 1; col <= colCount; col++)
            {
                // בדוק אם העמודה מכילה מזהה ארון תקף
                if (!columnNames.TryGetValue(col, out string columnName))
                {
                    continue;
                }
                
                // התעלם מעמודות שאינן מכילות מזהי ארונות
                if (string.IsNullOrWhiteSpace(columnName) || columnName.Equals("NaN"))
                {
                    continue;
                }
                
                // חלץ את מזהה הארון בהתאם לסוג חדר השרתים
                string rackId;
                
                // שינוי: שמור את המזהה המלא של הארון (כולל המספר אחרי המקף)
                if (dataCenterType == "RG" && columnName.Contains("-"))
                {
                    // עבור רמת גן, השתמש במזהה המלא כולל המספר אחרי המקף
                    rackId = columnName;
                    
                    // התעלם מעמודות Unnamed
                    if (columnName.StartsWith("Unnamed:"))
                    {
                        continue;
                    }
                }
                else
                {
                    // עבור פתח תקווה, השתמש בכותרת המלאה
                    rackId = columnName;
                    
                    // התעלם מעמודות Unnamed
                    if (columnName.StartsWith("Unnamed:"))
                    {
                        continue;
                    }
                }
                
                // בדוק שמזהה הארון מכיל לפחות אות אחת מ-A-Z
                if (!rackId.Any(char.IsLetter))
                {
                    continue; // דלג על עמודה זו אם אין אותיות במזהה
                }
                
                // יצירת רשימה חדשה לארון אם לא קיימת
                if (!racksData.ContainsKey(rackId))
                {
                    racksData[rackId] = new List<object>();
                }
                
                // רשימה זמנית לאחסון הציודים לפני הוספתם לרשימה הסופית
                var tempEquipmentList = new List<dynamic>();
                
                // עבור על כל השורות בעמודה (מתחיל משורה 2 כי שורה 1 היא כותרות)
                for (int row = 2; row <= rowCount; row++)
                {
                    // קריאת ערך התא
                    dynamic cell = worksheet.Cells[row, col];
                    string cellValue = cell?.Value?.ToString();
                    
                    // בדוק אם יש ערך בתא
                    if (string.IsNullOrWhiteSpace(cellValue))
                    {
                        continue;
                    }
                    
                    // חלץ את מספר היחידה (U) מהשורה - מהעמודה הראשונה
                    dynamic positionCell = worksheet.Cells[row, 1];
                    double position = 0; // אתחול ערך ברירת מחדל
                                        
                    if (positionCell?.Value != null && 
                        double.TryParse(positionCell.Value.ToString(), out position))
                    {
                        // position = U עליון (כפי שמופיע באקסל, למשל 42)
                        int topPosition = (int)position;
                        
                        // חישוב גודל
                        int size = CalculateEquipmentSize(worksheet, row, col, rowCount);
                        
                        // U תחתון = U עליון - גודל + 1
                        int bottomPosition = topPosition - size + 1;
                        
                        // הגנה: אם יצא שלילי או אפס - תקן
                        if (bottomPosition < 1)
                        {
                            size = topPosition; // צמצם את הגודל
                            bottomPosition = 1;
                        }

                        string equipmentType = DetermineEquipmentType(cellValue);

                        tempEquipmentList.Add(new EquipmentItem
                        {
                            StartPosition = bottomPosition,
                            SizeUnits = size,
                            Equipment = cellValue,
                            Type = equipmentType
                        });
                    }
                }
                
                // שנה ל (מיון מלמטה למעלה - U גבוה יותר קודם):
                tempEquipmentList = tempEquipmentList.OrderBy(e => e.StartPosition).ToList();
                
                // תיקון גדלים כדי למנוע חפיפות
                // startPosition = U תחתון, endPosition = U עליון
                for (int i = 0; i < tempEquipmentList.Count - 1; i++)
                {
                    var currentEquipment = tempEquipmentList[i];
                    var nextEquipment = tempEquipmentList[i + 1];
                    
                    // currentEquipment.StartPosition = U תחתון של הציוד הנוכחי
                    // currentEnd = U עליון של הציוד הנוכחי
                    int currentEnd = currentEquipment.StartPosition + currentEquipment.SizeUnits - 1;
                    
                    // אם הציוד הנוכחי חופף עם הציוד הבא (nextEquipment.StartPosition = U תחתון של הבא)
                    if (currentEnd >= nextEquipment.StartPosition)
                    {
                        // תקן את גודל הציוד הנוכחי כך שלא יהיה חפיפה
                        int newSize = nextEquipment.StartPosition - currentEquipment.StartPosition;
                        if (newSize < 1) newSize = 1;
                        
                        // עדכן את הגודל
                        tempEquipmentList[i] = new EquipmentItem
                        {
                            StartPosition = currentEquipment.StartPosition,
                            SizeUnits = newSize,
                            Equipment = currentEquipment.Equipment,
                            Type = currentEquipment.Type
                        };
                    }
                }
                
                // העבר את הציודים המתוקנים לרשימה הסופית
                foreach (var equipment in tempEquipmentList)
                {
                    racksData[rackId].Add(equipment);
                }
            }
            return racksData;
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"Error loading Excel data: {ex.Message}");
            throw;
        }
        finally
        {
            // Ensure proper cleanup of COM objects
            if (helper != null)
            {
                helper.Dispose();
            }
        }
    }

    private string DetermineEquipmentType(string equipment)
    {
        if (string.IsNullOrEmpty(equipment)) return "other";
        
        equipment = equipment.ToLower();
        
        if (equipment.Contains("server") || equipment.Contains("שרת") || 
            equipment.Contains("cl-") || equipment.Contains("power") || 
            equipment.Contains("dell") || equipment.Contains("hp ") ||
            equipment.Contains("ucs") || equipment.Contains("apollo"))
        {
            return "server";
        }
        else if (equipment.Contains("switch") || equipment.Contains("מתג") || 
                equipment.Contains("cisco") || equipment.Contains("sw") || 
                equipment.Contains("arista") || equipment.Contains("nexus") ||
                equipment.Contains("network") || equipment.Contains("ilo sw"))
        {
            return "switch";
        }
        else if (equipment.Contains("storage") || equipment.Contains("אחסון") || 
                equipment.Contains("ds") || equipment.Contains("emc") || 
                equipment.Contains("infinibox") || equipment.Contains("isilon") ||
                equipment.Contains("san") || equipment.Contains("tape"))
        {
            return "storage";
        }
        else
        {
            return "other";
        }
    }

    /// <summary>
    /// קבלת רשימת כל הציודים שיש להם חיבורים/הזנות מוגדרים בארון
    /// מחזיר Set של startPositions שיש להם קבצים
    /// </summary>
    [HttpGet]
    public IActionResult GetEquipmentWithConnections(
        string rackId, string dataCenterType)
    {
        try
        {
            if (string.IsNullOrEmpty(rackId) ||
                string.IsNullOrEmpty(dataCenterType))
            {
                return Ok(new { success = true, positions = new List<int>() });
            }

            var positionsWithConnections = new HashSet<int>();

            // ── סריקת קבצי חיבורים בלבד ──
            string connPattern =
                $"connections_{dataCenterType}_{rackId}_*.json";

            if (Directory.Exists(_connectionsFolderPath))
            {
                foreach (var file in Directory.GetFiles(
                    _connectionsFolderPath, connPattern))
                {
                    string fileName = Path.GetFileNameWithoutExtension(file);
                    string[] parts  = fileName.Split('_');

                    if (parts.Length >= 4 &&
                        int.TryParse(parts[^1], out int pos) &&
                        pos > 0)
                    {
                        try
                        {
                            string json = System.IO.File.ReadAllText(file);
                            var conns   = ReadConnectionsFlexible(json);
                            if (conns.Count > 0)
                                positionsWithConnections.Add(pos);
                        }
                        catch { /* דלג על קבצים פגומים */ }
                    }
                }
            }


            return Ok(new
            {
                success   = true,
                rackId,
                positions = positionsWithConnections.ToList()
            });
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine(
                $"[Connections] Error GetEquipmentWithConnections: " +
                $"{ex.Message}");
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// קבלת רשימת כל הציודים שיש להם הזנות חשמל מוגדרות בארון
    /// מחזיר Set של startPositions שיש להם קבצי powerfeeds
    /// </summary>
    [HttpGet]
    public IActionResult GetEquipmentWithPowerFeeds(
        string rackId, string dataCenterType)
    {
        try
        {
            if (string.IsNullOrEmpty(rackId) ||
                string.IsNullOrEmpty(dataCenterType))
            {
                return Ok(new
                {
                    success   = true,
                    rackId    = rackId ?? "",
                    positions = new List<int>()
                });
            }

            var positionsWithPowerFeeds = new HashSet<int>();

            // ── סריקת כל קבצי הזנות החשמל של הארון ──
            // פורמט שם קובץ: powerfeeds_{dataCenterType}_{rackId}_{startPosition}.json
            string feedsPattern =
                $"powerfeeds_{dataCenterType}_{rackId}_*.json";

            if (Directory.Exists(_connectionsFolderPath))
            {
                foreach (var file in Directory.GetFiles(
                    _connectionsFolderPath, feedsPattern))
                {
                    // ── חלץ את ה-startPosition משם הקובץ ──
                    // דוגמה: powerfeeds_PT_B1_5.json  → position = 5
                    // דוגמה: powerfeeds_RG_B1-2_12.json → position = 12
                    string fileName = Path.GetFileNameWithoutExtension(file);

                    // חלוקה: ["powerfeeds", "PT", "B1", "5"]
                    // או:    ["powerfeeds", "RG", "B1-2", "12"]
                    // הערה: rackId יכול להכיל מקפים (RG: B1-2)
                    // לכן ה-position תמיד האחרון ואנחנו לא יכולים פשוט לפצל ב-_

                    // ── גישה: הסר את הפרפיקס הידוע ואז קח את המספר האחרון ──
                    // הפרפיקס: "powerfeeds_{dataCenterType}_{rackId}_"
                    string prefix =
                        $"powerfeeds_{dataCenterType}_{rackId}_";

                    if (!fileName.StartsWith(prefix,
                            StringComparison.OrdinalIgnoreCase))
                    {
                        // ── fallback: חלץ לפי parts[^1] ──
                        string[] parts = fileName.Split('_');
                        if (parts.Length >= 4 &&
                            int.TryParse(parts[^1], out int posFromParts) &&
                            posFromParts > 0)
                        {
                            // בדוק שיש תוכן
                            try
                            {
                                string json = System.IO.File.ReadAllText(file);
                                var feeds = JsonSerializer
                                    .Deserialize<List<PowerFeed>>(json,
                                        new JsonSerializerOptions
                                        {
                                            PropertyNameCaseInsensitive = true
                                        })
                                    ?? new List<PowerFeed>();

                                if (feeds.Count > 0)
                                    positionsWithPowerFeeds.Add(posFromParts);
                            }
                            catch
                            {
                                /* דלג על קבצים פגומים */
                            }
                        }
                        continue;
                    }

                    // ── חלץ את ה-position מהסופית ──
                    string positionStr = fileName.Substring(prefix.Length);

                    if (!int.TryParse(positionStr, out int position) ||
                        position <= 0)
                    {
                        System.Diagnostics.Debug.WriteLine(
                            $"[PowerFeeds] Could not parse position " +
                            $"from file: {fileName}");
                        continue;
                    }

                    // ── בדוק שיש תוכן בקובץ (לא ריק / לא רשימה ריקה) ──
                    try
                    {
                        string json = System.IO.File.ReadAllText(file);

                        if (string.IsNullOrWhiteSpace(json))
                            continue;

                        var feeds = JsonSerializer
                            .Deserialize<List<PowerFeed>>(json,
                                new JsonSerializerOptions
                                {
                                    PropertyNameCaseInsensitive = true
                                })
                            ?? new List<PowerFeed>();

                        // הוסף רק אם יש לפחות הזנה אחת עם socketType מוגדר
                        if (feeds.Count > 0 &&
                            feeds.Any(f =>
                                !string.IsNullOrWhiteSpace(f.SocketType) ||
                                !string.IsNullOrWhiteSpace(f.Current)    ||
                                !string.IsNullOrWhiteSpace(f.Consumption)))
                        {
                            positionsWithPowerFeeds.Add(position);

                            System.Diagnostics.Debug.WriteLine(
                                $"[PowerFeeds] Found {feeds.Count} feeds " +
                                $"for {rackId} U{position}");
                        }
                    }
                    catch (JsonException ex)
                    {
                        System.Diagnostics.Debug.WriteLine(
                            $"[PowerFeeds] JSON error in {fileName}: " +
                            $"{ex.Message}");
                        /* דלג על קבצים פגומים */
                    }
                    catch (IOException ex)
                    {
                        System.Diagnostics.Debug.WriteLine(
                            $"[PowerFeeds] IO error reading {fileName}: " +
                            $"{ex.Message}");
                        /* דלג על קבצים נעולים */
                    }
                }
            }
            else
            {
                System.Diagnostics.Debug.WriteLine(
                    $"[PowerFeeds] Connections folder not found: " +
                    $"{_connectionsFolderPath}");
            }

            System.Diagnostics.Debug.WriteLine(
                $"[PowerFeeds] GetEquipmentWithPowerFeeds: " +
                $"rackId={rackId}, dc={dataCenterType}, " +
                $"found={positionsWithPowerFeeds.Count} positions");

            return Ok(new
            {
                success   = true,
                rackId,
                positions = positionsWithPowerFeeds.ToList()
            });
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine(
                $"[PowerFeeds] Error GetEquipmentWithPowerFeeds: " +
                $"{ex.Message}");
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    // הוספת מתודות חדשות לטיפול בחיבורים
    [HttpGet]
    public IActionResult GetEquipmentConnections(
        string equipmentId, string rackId,
        string dataCenterType, int startPosition)
    {
        try
        {
            string connectionsFilePath = Path.Combine(
                _connectionsFolderPath,
                $"connections_{dataCenterType}_{rackId}_{startPosition}.json");

            // ניסיון עם שם ישן
            if (!System.IO.File.Exists(connectionsFilePath))
            {
                string sanitized = new string(
                    equipmentId.Select(c =>
                        char.IsLetterOrDigit(c) ||
                        c == ' ' || c == '-' || c == '_'
                        ? c : '_').ToArray());

                connectionsFilePath = Path.Combine(
                    _connectionsFolderPath,
                    $"connections_{dataCenterType}_" +
                    $"{rackId}_{sanitized}.json");
            }

            if (!System.IO.File.Exists(connectionsFilePath))
            {
                return Ok(new { success = true,
                    connections = new List<Connection>() });
            }

            string jsonData =
                System.IO.File.ReadAllText(connectionsFilePath);

            // ── קריאה גמישה ──
            var connections = ReadConnectionsFlexible(jsonData);

            // ── מיגרציה: שמור מחדש בפורמט החדש ──
            try
            {
                string migrated =
                    JsonSerializer.Serialize(connections);
                string tmp = connectionsFilePath + ".tmp";
                System.IO.File.WriteAllText(tmp, migrated);
                System.IO.File.Move(tmp, connectionsFilePath,
                    overwrite: true);
            }
            catch { /* לא קריטי */ }

            return Ok(new { success = true, connections });
        }
        catch (Exception ex)
        {
            return BadRequest(new
            {
                success = false,
                error   = ex.Message
            });
        }
    }

    /// <summary>
    /// המרת קבצי חיבורים ישנים שבהם Port הוא int
    /// לפורמט החדש שבו Port הוא string
    /// </summary>
    private List<Connection> ConvertLegacyConnections(string jsonData)
    {
        var result = new List<Connection>();

        try
        {
            var rawList = JsonSerializer.Deserialize<List<JsonElement>>(jsonData);
            if (rawList == null) return result;

            foreach (var item in rawList)
            {
                var conn = new Connection();

                // ── Port: תמיכה ב-int וב-string ──
                if (item.TryGetProperty("Port", out var portProp) ||
                    item.TryGetProperty("port", out portProp))
                {
                    conn.Port = portProp.ValueKind == JsonValueKind.Number
                        ? portProp.GetInt32().ToString()   // ← המרה מ-int
                        : portProp.GetString() ?? "";       // ← כבר string
                }

                // ── שאר השדות ──
                if (item.TryGetProperty("Type", out var typeProp) ||
                    item.TryGetProperty("type", out typeProp))
                    conn.Type = typeProp.GetString() ?? "";

                if (item.TryGetProperty("Speed", out var speedProp) ||
                    item.TryGetProperty("speed", out speedProp))
                    conn.Speed = speedProp.GetString() ?? "";

                if (item.TryGetProperty("ConnectedTo", out var connProp) ||
                    item.TryGetProperty("connectedTo", out connProp))
                    conn.ConnectedTo = connProp.GetString() ?? "";

                if (item.TryGetProperty("Description", out var descProp) ||
                    item.TryGetProperty("description", out descProp))
                    conn.Description = descProp.GetString() ?? "";

                result.Add(conn);
            }

            // ── שמור מחדש בפורמט החדש (מיגרציה אוטומטית) ──
            // כך שבפעם הבאה הקריאה תצליח ישירות
            System.Diagnostics.Debug.WriteLine(
                $"[Connections] Migrated {result.Count} " +
                $"legacy connections to string Port format");
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine(
                $"[Connections] Error converting legacy: {ex.Message}");
        }

        return result;
    }

    [HttpPost]
    public IActionResult SaveEquipmentConnections(
        [FromBody] EquipmentConnectionsRequest request)
    {
        try
        {
            if (string.IsNullOrEmpty(request.RackId) ||
                string.IsNullOrEmpty(request.DataCenterType))
            {
                return BadRequest(new { success = false,
                    error = "חסרים פרמטרים נדרשים" });
            }

            // ── קרא חיבורים קיימים לפני השמירה ──
            string connectionsFilePath = Path.Combine(
                _connectionsFolderPath,
                $"connections_{request.DataCenterType}_" +
                $"{request.RackId}_{request.StartPosition}.json");

            List<Connection> existingConnections = new List<Connection>();
            if (System.IO.File.Exists(connectionsFilePath))
            {
                try
                {
                    string existingJson = System.IO.File.ReadAllText(connectionsFilePath);
                    existingConnections = ReadConnectionsFlexible(existingJson);
                }
                catch { /* דלג */ }
            }

            if (!IsFileAvailable(connectionsFilePath))
            {
                return BadRequest(new { success = false,
                    error = "הקובץ נעול. אנא נסה שוב." });
            }

            // ── שמור חיבורים חדשים ──
            string connectionsJson =
                JsonSerializer.Serialize(
                    request.Connections ?? new List<Connection>());
            string connTmp = connectionsFilePath + ".tmp";
            System.IO.File.WriteAllText(connTmp, connectionsJson);
            System.IO.File.Move(connTmp, connectionsFilePath,
                overwrite: true);

            // ── שמור הזנות חשמל ──
            if (request.PowerFeeds != null)
            {
                string feedsFilePath = GetPowerFeedsFilePath(
                    request.DataCenterType,
                    request.RackId,
                    request.StartPosition);

                string feedsJson =
                    JsonSerializer.Serialize(request.PowerFeeds);
                string feedsTmp = feedsFilePath + ".tmp";
                System.IO.File.WriteAllText(feedsTmp, feedsJson);
                System.IO.File.Move(feedsTmp, feedsFilePath,
                    overwrite: true);
            }

            // ── מחק חיבורים הפוכים של חיבורים שנמחקו ──
            var newConnections = request.Connections ?? new List<Connection>();
            RemoveDeletedReverseConnections(
                existingConnections,
                newConnections,
                request.DataCenterType,
                request.RackId,
                request.EquipmentId,
                request.StartPosition);

            // ── צור/עדכן חיבורים הפוכים לחיבורים הנותרים ──
            if (request.Connections != null)
            {
                CreateReverseConnections(
                    request.Connections,
                    request.DataCenterType,
                    request.RackId,
                    request.EquipmentId,
                    request.StartPosition);
            }

            return Ok(new { success = true,
                message = "החיבורים וההזנות נשמרו בהצלחה" });
        }
        catch (IOException ex)
            when (ex.Message.Contains("being used by another process"))
        {
            return BadRequest(new { success = false,
                error = "הקובץ נעול. אנא נסה שוב." });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false,
                error = ex.Message });
        }
    }

    /// <summary>
    /// מוחק חיבורים הפוכים (auto-link) של חיבורים שנמחקו
    /// </summary>
    private void RemoveDeletedReverseConnections(
        List<Connection> oldConnections,
        List<Connection> newConnections,
        string sourceDCType,
        string sourceRackId,
        string sourceEquipmentId,
        int sourcePosition)
    {
        // מצא חיבורים שהיו קיימים ועכשיו נמחקו
        var deletedConnections = oldConnections
            .Where(old => !newConnections.Any(n =>
                string.Equals(n.Port, old.Port,
                    StringComparison.OrdinalIgnoreCase)))
            .ToList();

        foreach (var deleted in deletedConnections)
        {
            if (string.IsNullOrEmpty(deleted.ConnectedTo))
                continue;

            string[] connectionSteps = deleted.ConnectedTo.Split(
                new[] { "→", "->" },
                StringSplitOptions.RemoveEmptyEntries);

            string finalConnection = connectionSteps.Last().Trim();

            var match = Regex.Match(
                finalConnection,
                @"\(([A-Z0-9\-]+)\s*\/\s*[UB]?-?(\d+)\s*\/\s*PORT\s*(\S+)\)",
                RegexOptions.IgnoreCase);

            if (!match.Success) continue;

            string targetRackId   = match.Groups[1].Value.Trim();
            int    targetPosition = int.Parse(match.Groups[2].Value.Trim());
            string targetPort     = match.Groups[3].Value.Trim();

            string targetDCType = sourceDCType;
            if (targetRackId.Contains("-"))
                targetDCType = "RG";
            else if (char.IsLetter(targetRackId[0]))
                targetDCType = "PT";

            string targetFilePath = Path.Combine(
                _connectionsFolderPath,
                $"connections_{targetDCType}_{targetRackId}_{targetPosition}.json");

            if (!System.IO.File.Exists(targetFilePath)) continue;

            try
            {
                string json = System.IO.File.ReadAllText(targetFilePath);
                var targetConnections = ReadConnectionsFlexible(json);

                // מחק את החיבור ההפוך שמצביע חזרה אלינו
                string reverseDescription =
                    $"{sourceEquipmentId} " +
                    $"({sourceRackId} / U-{sourcePosition} " +
                    $"/ PORT {deleted.Port})";

                int removed = targetConnections.RemoveAll(c =>
                    string.Equals(c.Port, targetPort,
                        StringComparison.OrdinalIgnoreCase) &&
                    c.ConnectedTo.Contains(reverseDescription));

                if (removed > 0)
                {
                    string tmpPath = targetFilePath + ".tmp";
                    System.IO.File.WriteAllText(
                        tmpPath,
                        JsonSerializer.Serialize(targetConnections));
                    System.IO.File.Move(tmpPath, targetFilePath,
                        overwrite: true);

                    System.Diagnostics.Debug.WriteLine(
                        $"[ReverseDelete] Removed {removed} reverse " +
                        $"connection(s) from {targetRackId} U{targetPosition} " +
                        $"port {targetPort}");
                }
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine(
                    $"[ReverseDelete] Error removing reverse connection: " +
                    $"{ex.Message}");
            }
        }
    }

    // *** פונקציה חדשה: בדיקה אם קובץ זמין לכתיבה ***
    private bool IsFileAvailable(string filePath)
    {
        if (!System.IO.File.Exists(filePath)) return true; // קובץ חדש - תמיד זמין
        
        try
        {
            using (var stream = new FileStream(filePath, FileMode.Open, 
                FileAccess.ReadWrite, FileShare.None))
            {
                return true;
            }
        }
        catch (IOException)
        {
            return false;
        }
    }

    // פונקציה ליצירת חיבורים הפוכים
    private void CreateReverseConnections(
        List<Connection> connections,
        string sourceDCType,
        string sourceRackId,
        string sourceEquipmentId,
        int sourcePosition)
    {
        foreach (var connection in connections)
        {
            if (string.IsNullOrEmpty(connection.ConnectedTo))
                continue;

            string[] connectionSteps = connection.ConnectedTo.Split(
                new[] { "→", "->" },
                StringSplitOptions.RemoveEmptyEntries);

            string finalConnection = connectionSteps.Last().Trim();

            // ── PORT עכשיו יכול להיות טקסט חופשי ──
            // פורמט: "Device Name (RackId / U-Position / PORT <value>)"
            var match = Regex.Match(
                finalConnection,
                @"\(([A-Z0-9\-]+)\s*\/\s*[UB]?-?(\d+)\s*\/\s*PORT\s*(\S+)\)",
                RegexOptions.IgnoreCase);

            if (match.Success)
            {
                string targetRackId  = match.Groups[1].Value.Trim();
                int    targetPosition = int.Parse(match.Groups[2].Value.Trim());
                string targetPort     = match.Groups[3].Value.Trim(); // string

                string targetDCType = sourceDCType;
                if (targetRackId.Contains("-"))
                    targetDCType = "RG";
                else if (char.IsLetter(targetRackId[0]))
                    targetDCType = "PT";

                string targetFilePath = Path.Combine(
                    _connectionsFolderPath,
                    $"connections_{targetDCType}_{targetRackId}_{targetPosition}.json");

                WriteReverseConnectionWithRetry(
                    targetFilePath,
                    targetPort,        // string
                    connection,
                    sourceEquipmentId,
                    sourceRackId,
                    sourcePosition);
            }
        }
    }

    private void WriteReverseConnectionWithRetry(
        string filePath,
        string targetPort,      // ← string במקום int
        Connection connection,
        string sourceEquipmentId,
        string sourceRackId,
        int    sourcePosition,
        int    maxRetries = 3,
        int    delayMs    = 200)
    {
        for (int attempt = 0; attempt < maxRetries; attempt++)
        {
            try
            {
                List<Connection> targetConnections = new List<Connection>();

                if (System.IO.File.Exists(filePath))
                {
                    string jsonData;
                    using (var fs = new FileStream(filePath,
                        FileMode.Open, FileAccess.Read, FileShare.Read))
                    using (var reader = new StreamReader(fs))
                    {
                        jsonData = reader.ReadToEnd();
                    }

                    targetConnections = ReadConnectionsFlexible(jsonData);
                }

                // חיפוש חיבור קיים לפי port (השוואת string)
                var existingConnection = targetConnections.FirstOrDefault(
                    c => string.Equals(c.Port, targetPort,
                        StringComparison.OrdinalIgnoreCase));

                string reverseDescription =
                    $"{sourceEquipmentId} " +
                    $"({sourceRackId} / U-{sourcePosition} " +
                    $"/ PORT {connection.Port})";

                if (existingConnection != null)
                {
                    if (!existingConnection.ConnectedTo
                            .Contains(reverseDescription))
                    {
                        existingConnection.ConnectedTo = reverseDescription;
                        existingConnection.Type        = connection.Type;
                        existingConnection.Speed       = connection.Speed;
                        existingConnection.Description =
                            $"Auto-linked to {sourceRackId}";
                    }
                }
                else
                {
                    targetConnections.Add(new Connection
                    {
                        Port        = targetPort,
                        Type        = connection.Type,
                        Speed       = connection.Speed,
                        ConnectedTo = reverseDescription,
                        Description = $"Auto-linked to {sourceRackId}"
                    });
                }

                string tmpPath = filePath + ".tmp";
                System.IO.File.WriteAllText(
                    tmpPath,
                    JsonSerializer.Serialize(targetConnections));
                System.IO.File.Move(tmpPath, filePath, overwrite: true);

                return; // הצלחה
            }
            catch (IOException ex) when (attempt < maxRetries - 1)
            {
                System.Diagnostics.Debug.WriteLine(
                    $"[Reverse] Attempt {attempt + 1} failed: " +
                    $"{ex.Message}. Retrying...");
                System.Threading.Thread.Sleep(delayMs * (attempt + 1));
            }
        }
    }

    // *** פונקציה חדשה: כתיבה עם retry ***
    private void WriteFileWithRetry(
        string filePath,
        string targetPort,
        Connection connection,
        string sourceEquipmentId,
        string sourceRackId,
        int    sourcePosition,
        int    maxRetries = 3,
        int    delayMs    = 200)
    {
        for (int attempt = 0; attempt < maxRetries; attempt++)
        {
            try
            {
                List<Connection> targetConnections = new List<Connection>();

                if (System.IO.File.Exists(filePath))
                {
                    string jsonData;
                    using (var fs = new FileStream(filePath,
                        FileMode.Open, FileAccess.Read,
                        FileShare.Read))
                    using (var reader = new StreamReader(fs))
                    {
                        jsonData = reader.ReadToEnd();
                    }

                    // ── קריאה גמישה: Port יכול להיות int או string ──
                    targetConnections =
                        ReadConnectionsFlexible(jsonData);
                }

                // חיפוש חיבור קיים
                var existingConnection =
                    targetConnections.FirstOrDefault(c =>
                        string.Equals(c.Port, targetPort,
                            StringComparison.OrdinalIgnoreCase));

                string reverseDescription =
                    $"{sourceEquipmentId} " +
                    $"({sourceRackId} / U-{sourcePosition} " +
                    $"/ PORT {connection.Port})";

                if (existingConnection != null)
                {
                    if (!existingConnection.ConnectedTo
                            .Contains(reverseDescription))
                    {
                        existingConnection.ConnectedTo =
                            reverseDescription;
                        existingConnection.Type =
                            connection.Type;
                        existingConnection.Speed       = connection.Speed;
                        existingConnection.Description =
                            $"Auto-linked to {sourceRackId}";
                    }
                }
                else
                {
                    targetConnections.Add(new Connection
                    {
                        Port        = targetPort,
                        Type        = connection.Type,
                        ConnectedTo = reverseDescription,
                        Description =
                            $"Auto-linked to {sourceRackId}"
                    });
                }

                string tmpPath = filePath + ".tmp";
                System.IO.File.WriteAllText(
                    tmpPath,
                    JsonSerializer.Serialize(targetConnections));
                System.IO.File.Move(tmpPath, filePath,
                    overwrite: true);

                return;
            }
            catch (IOException ex)
                when (attempt < maxRetries - 1)
            {
                System.Diagnostics.Debug.WriteLine(
                    $"[Retry {attempt + 1}] {ex.Message}");
                System.Threading.Thread.Sleep(
                    delayMs * (attempt + 1));
            }
        }
    }

    /// <summary>
    /// קריאת חיבורים מ-JSON בצורה גמישה -
    /// תומך ב-Port כ-int (ישן) וכ-string (חדש)
    /// </summary>
    private List<Connection> ReadConnectionsFlexible(string jsonData)
    {
        if (string.IsNullOrWhiteSpace(jsonData))
            return new List<Connection>();

        try
        {
            // ── ניסיון ראשון: קרא ישירות (פורמט חדש - Port הוא string) ──
            return JsonSerializer.Deserialize<List<Connection>>(
                jsonData,
                new JsonSerializerOptions
                {
                    PropertyNameCaseInsensitive = true
                })
                ?? new List<Connection>();
        }
        catch (JsonException)
        {
            // ── ניסיון שני: קרא כ-JsonElement גמיש (פורמט ישן - Port הוא int) ──
            try
            {
                var rawList =
                    JsonSerializer.Deserialize<List<JsonElement>>(jsonData)
                    ?? new List<JsonElement>();

                return rawList.Select(item =>
                {
                    // ── Port: int או string ──
                    string portStr = "";
                    if (item.TryGetProperty("Port", out var pp) ||
                        item.TryGetProperty("port", out pp))
                    {
                        portStr = pp.ValueKind == JsonValueKind.Number
                            ? pp.GetRawText()          // ← int → string
                            : pp.GetString() ?? "";     // ← כבר string
                    }

                    string GetStr(string name)
                    {
                        string lower = char.ToLower(name[0]) + name[1..];
                        if (item.TryGetProperty(name,  out var p1))
                            return p1.GetString() ?? "";
                        if (item.TryGetProperty(lower, out var p2))
                            return p2.GetString() ?? "";
                        return "";
                    }

                    return new Connection
                    {
                        Port        = portStr,
                        Type        = GetStr("Type"),
                        Speed       = GetStr("Speed"),
                        ConnectedTo = GetStr("ConnectedTo"),
                        Description = GetStr("Description")
                    };
                }).ToList();
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine(
                    $"[Connections] Parse failed: {ex.Message}");
                return new List<Connection>();
            }
        }
    }

    [HttpPost]
    public async Task<IActionResult> UploadConnectionsFile()
    {
        try
        {
            // Check if file exists in request
            if (Request.Form.Files.Count == 0)
            {
                return BadRequest(new { success = false, error = "לא נמצא קובץ בבקשה" });
            }
            
            var file = Request.Form.Files[0];
            
            // Get parameters from form
            string equipmentId = Request.Form["equipmentId"];
            string rackId = Request.Form["rackId"];
            string dataCenterType = Request.Form["dataCenterType"];
            int startPosition = 0;
            int.TryParse(Request.Form["startPosition"], out startPosition);
            
            // Validate required parameters
            if (string.IsNullOrEmpty(rackId) || string.IsNullOrEmpty(dataCenterType) || startPosition <= 0)
            {
                return BadRequest(new { success = false, error = "חסרים פרמטרים נדרשים" });
            }
            
            // Validate file format
            if (!file.FileName.EndsWith(".xlsx") && !file.FileName.EndsWith(".xls") && !file.FileName.EndsWith(".csv"))
            {
                return BadRequest(new { success = false, error = "הקובץ חייב להיות בפורמט Excel או CSV" });
            }
            
            // Save file to temporary location
            string tempFilePath = Path.Combine(Path.GetTempPath(), file.FileName);
            using (var stream = new FileStream(tempFilePath, FileMode.Create))
            {
                await file.CopyToAsync(stream);
            }
            
            // Read connections data from file
            List<EquipmentConnection> connections;
            if (file.FileName.EndsWith(".csv"))
            {
                connections = ReadConnectionsFromCSV(tempFilePath);
            }
            else
            {
                connections = ReadConnectionsFromExcel(tempFilePath);
            }
            
            // Delete temporary file
            System.IO.File.Delete(tempFilePath);
            
            // **הסרנו את השמירה האוטומטית - רק מחזירים את הנתונים**
            // Return connections data without saving
            return Ok(new { success = true, connections, message = "החיבורים נטענו בהצלחה (טרם נשמרו)" });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    [HttpGet]
    public IActionResult GetPowerFeeds(
        string rackId, string dataCenterType, int startPosition)
    {
        try
        {
            if (string.IsNullOrEmpty(rackId) ||
                string.IsNullOrEmpty(dataCenterType) ||
                startPosition <= 0)
            {
                return Ok(new { success = true,
                    feeds = new List<PowerFeed>() });
            }

            string feedsFilePath = GetPowerFeedsFilePath(
                dataCenterType, rackId, startPosition);

            if (!System.IO.File.Exists(feedsFilePath))
            {
                return Ok(new { success = true,
                    feeds = new List<PowerFeed>() });
            }

            string json = System.IO.File.ReadAllText(feedsFilePath);
            var feeds   = JsonSerializer.Deserialize<List<PowerFeed>>(json,
                new JsonSerializerOptions
                {
                    PropertyNameCaseInsensitive = true
                })
                ?? new List<PowerFeed>();

            return Ok(new { success = true, feeds });
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine(
                $"[PowerFeeds] Error GetPowerFeeds: {ex.Message}");
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    // פונקציה חדשה לקריאת חיבורים מקובץ CSV
    private List<EquipmentConnection> ReadConnectionsFromCSV(string filePath)
    {
        var connections = new List<EquipmentConnection>();
        
        try
        {
            // קריאת כל שורות הקובץ
            string[] lines = System.IO.File.ReadAllLines(filePath);
            
            // דילוג על שורת הכותרות (אם קיימת)
            for (int i = 1; i < lines.Length; i++)
            {
                string line = lines[i];
                if (string.IsNullOrWhiteSpace(line)) continue;
                
                // פיצול השורה לפי פסיקים
                string[] values = line.Split(',');
                
                // וידוא שיש מספיק ערכים בשורה
                if (values.Length >= 1)
                {
                    // ← PORT הוא string - קח ישירות ללא TryParse
                    string port = values[0].Trim();

                    // דלג על שורות ריקות לחלוטין
                    if (!string.IsNullOrWhiteSpace(port))
                    {
                        string type        = values.Length >= 2 ? values[1].Trim() : "";
                        string speed       = values.Length >= 3 ? values[2].Trim() : "";
                        string connectedTo = values.Length >= 4 ? values[3].Trim() : "";
                        string description = values.Length >= 5 ? values[4].Trim() : "";

                        connections.Add(new EquipmentConnection
                        {
                            Port        = port,
                            Type        = type,
                            Speed       = speed,
                            ConnectedTo = connectedTo,
                            Description = description
                        });
                    }
                }
            }
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"Error reading connections from CSV: {ex.Message}");
            throw;
        }
        
        return connections;
    }

    // פונקציה לקריאת חיבורים מקובץ אקסל
    private List<EquipmentConnection> ReadConnectionsFromExcel(string filePath)
    {
        var connections = new List<EquipmentConnection>();
        
        using (var helper = new OfficeInteropHelper(OfficeInteropHelper.OfficeApplication.Excel))
        {
            try
            {
                var workbook = helper.OpenWorkbook(filePath);
                var worksheet = helper.GetWorksheet(1); // גיליון ראשון
                
                // קבלת טווח הנתונים
                dynamic usedRange = worksheet.UsedRange;
                int rowCount = usedRange.Rows.Count;
                
                // התחלה משורה 2 (אחרי הכותרות)
                for (int row = 2; row <= rowCount; row++)
                {
                    // קריאת נתוני החיבור
                    dynamic portCell = worksheet.Cells[row, 1];

                    // ← PORT הוא string - קח ישירות ללא TryParse
                    string port = portCell?.Value?.ToString()?.Trim() ?? "";

                    if (!string.IsNullOrWhiteSpace(port))
                    {
                        string type        = worksheet.Cells[row, 2]?.Value?.ToString() ?? "";
                        string speed       = worksheet.Cells[row, 3]?.Value?.ToString() ?? "";
                        string connectedTo = worksheet.Cells[row, 4]?.Value?.ToString() ?? "";
                        string description = worksheet.Cells[row, 5]?.Value?.ToString() ?? "";

                        connections.Add(new EquipmentConnection
                        {
                            Port        = port,
                            Type        = type,
                            Speed       = speed,
                            ConnectedTo = connectedTo,
                            Description = description
                        });
                    }
                }
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine($"Error reading connections from Excel: {ex.Message}");
                throw;
            }
        }
        
        return connections;
    }

    [HttpPost]
    public IActionResult AddEquipment([FromBody] EquipmentRequest request)
    {
        try
        {
            // Validate request
            if (string.IsNullOrEmpty(request.RackId) || string.IsNullOrEmpty(request.DataCenterType) || 
                string.IsNullOrEmpty(request.Equipment) || request.StartPosition <= 0 || request.SizeUnits <= 0)
            {
                return BadRequest(new { success = false, error = "Missing required parameters" });
            }

            var placementError = GetUPlacementError(
                request.RackId,
                request.DataCenterType,
                request.StartPosition,
                request.SizeUnits);
            if (placementError != null)
            {
                return BadRequest(new { success = false, error = placementError.Value.Error, reason = placementError.Value.Reason });
            }

            // Load current rack data
            var racksData = LoadRacksDataFromExcel(request.DataCenterType);
            
            if (!racksData.TryGetValue(request.RackId, out var rackData))
            {
                rackData = new List<object>();
                racksData[request.RackId] = rackData;
            }

            // קביעת סוג הציוד
            string equipmentType = DetermineEquipmentType(request.Equipment);

            // Add new equipment
            var newEquipment = new EquipmentItem
            {
                StartPosition = request.StartPosition,
                SizeUnits = request.SizeUnits,
                Equipment = request.Equipment,
                Type = equipmentType
            };
            
            rackData.Add(newEquipment);

            // Save updated data
            SaveRacksData(request.DataCenterType, racksData);

            // החזרת הציוד החדש בתשובה
            return Ok(new { 
                success = true, 
                message = "Equipment added successfully",
                equipment = newEquipment
            });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    [HttpGet]
    public IActionResult CheckUPositionsAvailability(string rackId, string dataCenterType, int startPosition, int sizeUnits, int originalStartPosition = 0, string originalEquipment = "")
    {
        try
        {
            var placementError = GetUPlacementError(
                rackId, dataCenterType, startPosition, sizeUnits,
                null, originalStartPosition, originalEquipment);
            if (placementError != null)
            {
                return Ok(new {
                    isAvailable = false,
                    reason = placementError.Value.Reason,
                    error = placementError.Value.Error
                });
            }
            return Ok(new { isAvailable = true, reason = "available" });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    [HttpPut]
    public IActionResult EditEquipment([FromBody] EditEquipmentRequest request)
    {
        try
        {
            if (string.IsNullOrEmpty(request.RackId) || 
                string.IsNullOrEmpty(request.DataCenterType) || 
                request.OriginalStartPosition <= 0 || 
                request.NewStartPosition <= 0 || 
                request.NewSizeUnits <= 0)
            {
                return BadRequest(new { success = false, 
                    error = "Missing required parameters" });
            }

            if (string.IsNullOrEmpty(request.NewRackId))
                request.NewRackId = request.RackId;

            // תמיכה בשינוי אתר
            if (string.IsNullOrEmpty(request.NewDataCenterType))
                request.NewDataCenterType = request.DataCenterType;

            bool isMovingToNewRack = !string.Equals(
                request.RackId, request.NewRackId, 
                StringComparison.OrdinalIgnoreCase);

            bool isMovingToNewSite = !string.Equals(
                request.DataCenterType, request.NewDataCenterType,
                StringComparison.OrdinalIgnoreCase);

            // טעינת נתוני אתר המקור
            var sourceRacksData = LoadRacksDataFromExcel(request.DataCenterType);

            if (!sourceRacksData.TryGetValue(request.RackId, out var sourceRackData))
            {
                return NotFound(new { success = false, 
                    error = $"Rack {request.RackId} not found" });
            }

            // מציאת הציוד המקורי
            int indexToRemove = -1;
            for (int i = 0; i < sourceRackData.Count; i++)
            {
                int pos  = GetIntProperty(sourceRackData[i], "startPosition");
                string nm = GetStringProperty(sourceRackData[i], "equipment");
                if (pos == request.OriginalStartPosition && 
                    string.Equals(nm, request.OriginalEquipment, 
                        StringComparison.OrdinalIgnoreCase))
                {
                    indexToRemove = i;
                    break;
                }
            }

            if (indexToRemove < 0)
                return NotFound(new { success = false, 
                    error = "Equipment not found" });

            // הסרה מהארון המקורי
            sourceRackData.RemoveAt(indexToRemove);

            // טעינת נתוני אתר היעד (יכול להיות שונה)
            Dictionary<string, List<object>> targetRacksData;
            List<object> targetRackData;

            if (isMovingToNewSite)
            {
                // מעבר בין אתרים - טען נתוני אתר היעד
                targetRacksData = LoadRacksDataFromExcel(request.NewDataCenterType);
            }
            else
            {
                targetRacksData = sourceRacksData;
            }

            if (isMovingToNewRack || isMovingToNewSite)
            {
                if (!targetRacksData.TryGetValue(request.NewRackId, out targetRackData))
                {
                    targetRackData = new List<object>();
                    targetRacksData[request.NewRackId] = targetRackData;
                }
            }
            else
            {
                targetRackData = sourceRackData;
            }
            string siteDisplayName = GetSiteDisplayName(request.NewDataCenterType);
            string rackDisplayName = GetRackDisplayName(request.NewRackId, request.NewDataCenterType);

            var placementError = GetUPlacementError(
                request.NewRackId,
                request.NewDataCenterType,
                request.NewStartPosition,
                request.NewSizeUnits,
                targetRackData);

            if (placementError != null)
            {
                // החזרת הציוד למקומו המקורי
                sourceRackData.Insert(indexToRemove, new EquipmentItem
                {
                    StartPosition = request.OriginalStartPosition,
                    SizeUnits     = 1,
                    Equipment     = request.OriginalEquipment,
                    Type          = DetermineEquipmentType(request.OriginalEquipment)
                });

                return BadRequest(new { success = false, 
                    error = placementError.Value.Error,
                    reason = placementError.Value.Reason });
            }

            // הוספה לארון היעד
            targetRackData.Add(new EquipmentItem
            {
                StartPosition = request.NewStartPosition,
                SizeUnits     = request.NewSizeUnits,
                Equipment     = request.NewEquipment,
                Type          = DetermineEquipmentType(request.NewEquipment)
            });

            // טיפול בקובץ חיבורים
            MoveConnectionsFile(
                request.DataCenterType,
                request.RackId,      request.OriginalStartPosition, 
                request.OriginalEquipment,
                request.NewRackId,   request.NewStartPosition, 
                request.NewEquipment);

            // שמירת שני האתרים
            SaveRacksData(request.DataCenterType, sourceRacksData);

            if (isMovingToNewSite)
            {
                SaveRacksData(request.NewDataCenterType, targetRacksData);
            }

            return Ok(new { 
                success = true, 
                movedToNewRack = isMovingToNewRack || isMovingToNewSite,
                movedToNewSite = isMovingToNewSite,
                newRackId = request.NewRackId,
                newDataCenterType = request.NewDataCenterType,
                message = isMovingToNewSite
                    ? $"הציוד הועבר בהצלחה לארון {rackDisplayName} באתר {siteDisplayName}"
                    : isMovingToNewRack 
                        ? $"הציוד הועבר בהצלחה לארון {rackDisplayName}" 
                        : "הציוד עודכן בהצלחה"
            });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// העתקת ציוד - יצירת עותק חדש (לא מוחק את המקור)
    /// תומך בהעתקה בתוך אותו אתר ובין אתרים
    /// </summary>
    [HttpPost]
    public IActionResult CopyEquipment([FromBody] CopyEquipmentRequest request)
    {
        try
        {
            if (string.IsNullOrEmpty(request.SourceRackId)         ||
                string.IsNullOrEmpty(request.SourceDataCenterType) ||
                string.IsNullOrEmpty(request.TargetRackId)         ||
                string.IsNullOrEmpty(request.TargetDataCenterType) ||
                request.SourceStartPosition <= 0                   ||
                request.TargetStartPosition <= 0                   ||
                request.TargetSizeUnits     <= 0)
            {
                return BadRequest(new { success = false, 
                    error = "Missing required parameters" });
            }

            // טעינת אתר המקור
            var sourceRacksData = LoadRacksDataFromExcel(request.SourceDataCenterType);

            if (!sourceRacksData.TryGetValue(request.SourceRackId, out var sourceRackData))
                return NotFound(new { success = false, 
                    error = $"Rack {request.SourceRackId} not found" });

            // מציאת הציוד המקורי
            EquipmentItem? sourceItem = null;
            foreach (var obj in sourceRackData)
            {
                int pos = GetIntProperty(obj, "startPosition");
                string nm = GetStringProperty(obj, "equipment");
                if (pos == request.SourceStartPosition &&
                    string.Equals(nm, request.SourceEquipment,
                        StringComparison.OrdinalIgnoreCase))
                {
                    sourceItem = new EquipmentItem
                    {
                        StartPosition = pos,
                        SizeUnits     = GetIntProperty(obj, "size_units"),
                        Equipment     = nm,
                        Type          = GetStringProperty(obj, "type")
                    };
                    break;
                }
            }

            if (sourceItem == null)
                return NotFound(new { success = false, 
                    error = "Equipment not found in source rack" });

            // טעינת אתר היעד (יכול להיות שונה)
            Dictionary<string, List<object>> targetRacksData;

            bool isCrossSite = !string.Equals(
                request.SourceDataCenterType,
                request.TargetDataCenterType,
                StringComparison.OrdinalIgnoreCase);

            string siteDisplayName = GetSiteDisplayName(request.TargetDataCenterType);
            string rackDisplayName = GetRackDisplayName(request.TargetRackId, request.TargetDataCenterType);

            if (isCrossSite)
                targetRacksData = LoadRacksDataFromExcel(request.TargetDataCenterType);
            else
                targetRacksData = sourceRacksData;

            if (!targetRacksData.TryGetValue(request.TargetRackId, out var targetRackData))
            {
                targetRackData = new List<object>();
                targetRacksData[request.TargetRackId] = targetRackData;
            }

            var placementError = GetUPlacementError(
                request.TargetRackId,
                request.TargetDataCenterType,
                request.TargetStartPosition,
                request.TargetSizeUnits,
                targetRackData);

            if (placementError != null)
            {
                return BadRequest(new { success = false, 
                    error = placementError.Value.Error,
                    reason = placementError.Value.Reason });
            }

            // יצירת העותק
            string targetEquipmentName = string.IsNullOrEmpty(request.TargetEquipment)
                ? sourceItem.Equipment
                : request.TargetEquipment;

            targetRackData.Add(new EquipmentItem
            {
                StartPosition = request.TargetStartPosition,
                SizeUnits     = request.TargetSizeUnits,
                Equipment     = targetEquipmentName,
                Type          = DetermineEquipmentType(targetEquipmentName)
            });

            // שמירה
            if (isCrossSite)
            {
                SaveRacksData(request.TargetDataCenterType, targetRacksData);
            }
            else
            {
                SaveRacksData(request.SourceDataCenterType, sourceRacksData);
            }

            return Ok(new { 
                success = true, 
                isCrossSite,
                targetRackId = request.TargetRackId,
                targetDataCenterType = request.TargetDataCenterType,
                message = isCrossSite
                    ? $"הציוד הועתק בהצלחה לארון {rackDisplayName} באתר {siteDisplayName}"
                    : $"הציוד הועתק בהצלחה לארון {rackDisplayName}"
            });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// מחזיר שם תצוגה לאתר (DataCenterType)
    /// </summary>
    private string GetSiteDisplayName(string dataCenterType)
    {
        if (string.IsNullOrEmpty(dataCenterType))
            return dataCenterType ?? "";

        // בדוק אם זה אתר דינמי (layout:xxx)
        if (dataCenterType.StartsWith("layout:", 
                StringComparison.OrdinalIgnoreCase))
        {
            // נסה לקחת שם מה-RoomLayouts
            string roomId = dataCenterType.Substring("layout:".Length);
            var rooms = _roomLayouts.GetRooms();
            var room = rooms.FirstOrDefault(r => 
                string.Equals(r.Id, roomId, 
                    StringComparison.OrdinalIgnoreCase));

            if (room != null && !string.IsNullOrEmpty(room.SiteName))
                return room.SiteName;

            return roomId; // fallback לID
        }

        // אתרים קלאסיים
        return dataCenterType switch
        {
            "RG" => "רמת גן",
            "PT" => "פתח תקווה",
            _    => dataCenterType
        };
    }

    /// <summary>
    /// מחזיר שם תצוגה לארון (RackId)
    /// אם יש שם מוגדר ב-RoomLayouts - מחזיר אותו,
    /// אחרת מחזיר את ה-ID
    /// </summary>
    private string GetRackDisplayName(string rackId, string dataCenterType)
    {
        if (string.IsNullOrEmpty(rackId))
            return rackId ?? "";

        try
        {
            // נסה לקחת שם מה-RoomLayouts
            var rooms = _roomLayouts.GetRooms();

            foreach (var room in rooms)
            {
                if (room.Rows == null) continue;

                foreach (var row in room.Rows)
                {
                    if (row.Racks == null) continue;

                    foreach (var rack in row.Racks)
                    {
                        if (string.Equals(rack.Id, rackId,
                                StringComparison.OrdinalIgnoreCase))
                        {
                            // יש שם מוגדר - החזר אותו
                            if (!string.IsNullOrEmpty(rack.Label))
                                return rack.Label;

                            // אין שם - החזר את ה-ID
                            return rackId;
                        }
                    }
                }
            }
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine(
                $"[GetRackDisplayName] Error: {ex.Message}");
        }

        // fallback - החזר את ה-ID
        return rackId;
    }

    /// <summary>
    /// העתקת ארון שלם - כל הציודים עוברים לאותם U בארון היעד
    /// תומך בהעתקה בתוך אותו אתר ובין אתרים
    /// </summary>
    [HttpPost]
    public IActionResult CopyRack([FromBody] CopyRackRequest request)
    {
        try
        {
            if (string.IsNullOrEmpty(request.SourceRackId)         ||
                string.IsNullOrEmpty(request.SourceDataCenterType) ||
                string.IsNullOrEmpty(request.TargetRackId)         ||
                string.IsNullOrEmpty(request.TargetDataCenterType))
            {
                return BadRequest(new { success = false, 
                    error = "Missing required parameters" });
            }

            if (string.Equals(request.SourceRackId, request.TargetRackId,
                StringComparison.OrdinalIgnoreCase) &&
                string.Equals(request.SourceDataCenterType, request.TargetDataCenterType,
                StringComparison.OrdinalIgnoreCase))
            {
                return BadRequest(new { success = false,
                    error = "ארון המקור וארון היעד זהים" });
            }

            // טעינת נתוני אתר המקור
            var sourceRacksData = LoadRacksDataFromExcel(request.SourceDataCenterType);

            if (!sourceRacksData.TryGetValue(request.SourceRackId, out var sourceRackData)
                || sourceRackData.Count == 0)
            {
                return NotFound(new { success = false, 
                    error = $"ארון {GetRackDisplayName(request.SourceRackId, request.SourceDataCenterType)} ריק או לא נמצא" });
            }

            bool isCrossSite = !string.Equals(
                request.SourceDataCenterType,
                request.TargetDataCenterType,
                StringComparison.OrdinalIgnoreCase);

            string rackDisplayName = GetRackDisplayName(request.TargetRackId, request.TargetDataCenterType);
            // טעינת נתוני אתר היעד
            Dictionary<string, List<object>> targetRacksData;

            if (isCrossSite)
                targetRacksData = LoadRacksDataFromExcel(request.TargetDataCenterType);
            else
                targetRacksData = sourceRacksData;

            // הגנה: אם ארון היעד לא ריק ולא מאושר דריסה - שגיאה
            if (targetRacksData.TryGetValue(request.TargetRackId, out var existingTarget)
                && existingTarget.Count > 0
                && !request.OverwriteTarget)
            {
                
                return BadRequest(new { success = false,
                    error = $"ארון {rackDisplayName} כבר מכיל ציוד. שלח overwriteTarget=true לאישור דריסה.",                    
                    requiresConfirmation = true,
                    existingCount = existingTarget.Count
                });
            }

            // יצירת רשימת הציודים החדשה (עותק מדויק)
            var newRackData = new List<object>();

            // ── בדיקת חפיפות אם לא אמור לדרוס ──
            if (!request.OverwriteTarget &&
                targetRacksData.TryGetValue(request.TargetRackId, out var existTarget) &&
                existTarget.Count > 0)
            {
                // בדוק אם יש חפיפות ספציפיות
                var conflictDetails = new List<string>();
                
                foreach (var srcObj in sourceRackData)
                {
                    int srcStart = GetIntProperty(srcObj, "startPosition");
                    int srcSize  = GetIntProperty(srcObj, "size_units");
                    if (srcSize <= 0) srcSize = 1;
                    int srcEnd   = srcStart + srcSize - 1;
                    
                    foreach (var tgtObj in existTarget)
                    {
                        int tgtStart = GetIntProperty(tgtObj, "startPosition");
                        int tgtSize  = GetIntProperty(tgtObj, "size_units");
                        if (tgtSize <= 0) tgtSize = 1;
                        int tgtEnd   = tgtStart + tgtSize - 1;
                        
                        if (srcStart <= tgtEnd && srcEnd >= tgtStart)
                        {
                            string srcName = GetStringProperty(srcObj, "equipment");
                            string tgtName = GetStringProperty(tgtObj, "equipment");
                            conflictDetails.Add(
                                $"U{srcStart}-U{srcEnd}: \"{srcName}\" " +
                                $"חופף עם \"{tgtName}\"");
                        }
                    }
                }
                
                if (conflictDetails.Count > 0)
                {
                    return BadRequest(new
                    {
                        success              = false,
                        requiresConfirmation = true,
                        existingCount        = existTarget.Count,
                        conflictCount        = conflictDetails.Count,
                        conflicts            = conflictDetails.Take(5).ToList(),
                        error = $"נמצאו {conflictDetails.Count} חפיפות בארון היעד"
                    });
                }
            }

            foreach (var obj in sourceRackData)
            {
                int startPos = GetIntProperty(obj, "startPosition");
                int sizeUnits = GetIntProperty(obj, "size_units");
                string equipment = GetStringProperty(obj, "equipment");
                string type = GetStringProperty(obj, "type");

                if (sizeUnits <= 0) sizeUnits = 1;
                if (string.IsNullOrEmpty(type))
                    type = DetermineEquipmentType(equipment);

                newRackData.Add(new EquipmentItem
                {
                    StartPosition = startPos,
                    SizeUnits     = sizeUnits,
                    Equipment     = equipment,
                    Type          = type
                });
            }

            // שמירה בארון היעד
            targetRacksData[request.TargetRackId] = newRackData;

            if (isCrossSite)
            {
                SaveRacksData(request.TargetDataCenterType, targetRacksData);
            }
            else
            {
                SaveRacksData(request.SourceDataCenterType, sourceRacksData);
            }

            string siteDisplayName = GetSiteDisplayName(request.TargetDataCenterType);

            return Ok(new { 
                success = true,
                isCrossSite,
                copiedCount = newRackData.Count,
                sourceRackId = request.SourceRackId,
                targetRackId = request.TargetRackId,
                targetDataCenterType = request.TargetDataCenterType,
                message = isCrossSite
                    ? $"הארון הועתק בהצלחה: {newRackData.Count} ציודים הועתקו לארון {rackDisplayName} באתר {siteDisplayName}"
                    : $"הארון הועתק בהצלחה: {newRackData.Count} ציודים הועתקו לארון {rackDisplayName}"
            });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// העלאת קובץ אקסל לארון ספציפי - מחזיר תצוגה מקדימה לפני שמירה
    /// </summary>
    [HttpPost]
    public async Task<IActionResult> UploadRackExcel()
    {
        try
        {
            if (Request.Form.Files.Count == 0)
                return BadRequest(new { success = false,
                    error = "לא נמצא קובץ בבקשה" });

            var file           = Request.Form.Files[0];
            string rackId      = Request.Form["rackId"];
            string dcType      = Request.Form["dataCenterType"];
            bool   saveNow     = Request.Form["saveNow"] == "true"; // ← חדש

            if (string.IsNullOrEmpty(rackId) || string.IsNullOrEmpty(dcType))
                return BadRequest(new { success = false,
                    error = "חסרים פרמטרים: rackId, dataCenterType" });

            bool isExcel = file.FileName.EndsWith(".xlsx",
                            StringComparison.OrdinalIgnoreCase) ||
                        file.FileName.EndsWith(".xls",
                            StringComparison.OrdinalIgnoreCase);
            bool isCsv   = file.FileName.EndsWith(".csv",
                            StringComparison.OrdinalIgnoreCase);

            if (!isExcel && !isCsv)
                return BadRequest(new { success = false,
                    error = "פורמט קובץ לא נתמך. יש להעלות Excel (.xlsx/.xls) או CSV" });

            if (file.Length > 5 * 1024 * 1024)
                return BadRequest(new { success = false,
                    error = "הקובץ גדול מדי (מקסימום 5MB)" });

            string tempFilePath = Path.Combine(
                Path.GetTempPath(),
                $"rack_upload_{Guid.NewGuid()}{Path.GetExtension(file.FileName)}");

            try
            {
                await using (var stream = new FileStream(tempFilePath, FileMode.Create))
                    await file.CopyToAsync(stream);

                List<EquipmentItem> parsedItems;

                if (isCsv)
                    parsedItems = ParseRackEquipmentFromCsv(tempFilePath);
                else
                    parsedItems = ParseRackEquipmentFromExcel(
                        tempFilePath, rackId,
                        GetRackDisplayName(rackId, dcType));

                if (parsedItems.Count == 0)
                    return BadRequest(new { success = false,
                        error = "הקובץ ריק או לא מכיל נתונים תקינים." });

                var overlapError = ValidateNoInternalOverlaps(parsedItems, rackId);
                if (overlapError != null)
                    return BadRequest(new { success = false, error = overlapError });

                int uLimit = _roomLayouts.GetUSize(rackId);
                var outOfRange = parsedItems.Where(item =>
                    item.StartPosition < 1 ||
                    item.StartPosition + item.SizeUnits - 1 > uLimit).ToList();

                if (outOfRange.Count > 0)
                {
                    var names = outOfRange
                        .Select(i => $"\"{i.Equipment}\" " +
                                    $"(U{i.StartPosition}–" +
                                    $"U{i.StartPosition + i.SizeUnits - 1})")
                        .Take(3);
                    return BadRequest(new { success = false,
                        error = $"ציודים חורגים מגבולות הארון ({uLimit}U): " +
                                $"{string.Join(", ", names)}" });
                }

                // ── אם saveNow=false → החזר תצוגה מקדימה בלבד ──
                if (!saveNow)
                {
                    return Ok(new
                    {
                        success     = true,
                        previewOnly = true,              // ← סימון שזו תצוגה מקדימה
                        count       = parsedItems.Count,
                        rackId,
                        uLimit,
                        equipment   = parsedItems,
                        message     = $"זוהו {parsedItems.Count} ציודים - אשר לשמירה"
                    });
                }

                // ── saveNow=true → שמור ──
                if (dcType.StartsWith("layout:", StringComparison.OrdinalIgnoreCase))
                    OverwriteRackInLayoutCache(dcType, rackId, parsedItems);
                else
                {
                    var racksData = LoadRacksDataFromExcel(dcType);
                    racksData[rackId] = parsedItems.Cast<object>().ToList();
                    SaveRacksData(dcType, racksData);
                }

                return Ok(new
                {
                    success   = true,
                    previewOnly = false,
                    count     = parsedItems.Count,
                    rackId,
                    equipment = parsedItems,
                    message   = $"הארון עודכן בהצלחה: {parsedItems.Count} ציודים נטענו"
                });
            }
            finally
            {
                if (System.IO.File.Exists(tempFilePath))
                    try { System.IO.File.Delete(tempFilePath); } catch { }
            }
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"[RackExcel] Error: {ex.Message}");
            return BadRequest(new { success = false,
                error = $"שגיאה בהעלאת הקובץ: {ex.Message}" });
        }
    }

    /// <summary>
    /// קריאת ציודים מקובץ CSV
    /// פורמט עמודות: Equipment, StartPosition, SizeUnits, Type
    /// </summary>
    private List<EquipmentItem> ParseRackEquipmentFromCsv(string filePath)
    {
        var result = new List<EquipmentItem>();

        string[] lines = System.IO.File.ReadAllLines(filePath);
        if (lines.Length < 2) return result;

        // ── זיהוי אינדקסי עמודות מהכותרת ──
        string[] headers = lines[0]
            .Split(',')
            .Select(h => h.Trim().ToLowerInvariant())
            .ToArray();

        int idxEquipment  = FindColumnIndex(headers,
            "equipment", "name", "שם ציוד", "ציוד");
        int idxPosition   = FindColumnIndex(headers,
            "startposition", "position", "u", "מיקום", "u position");
        int idxSize       = FindColumnIndex(headers,
            "sizeunits", "size", "units", "גודל", "size units");
        int idxType       = FindColumnIndex(headers,
            "type", "סוג");

        // Equipment ו-StartPosition חובה
        if (idxEquipment < 0 || idxPosition < 0)
        {
            throw new InvalidDataException(
                "הקובץ חייב לכלול עמודות: Equipment, StartPosition");
        }

        for (int i = 1; i < lines.Length; i++)
        {
            string line = lines[i];
            if (string.IsNullOrWhiteSpace(line)) continue;

            // תמיכה בגרשיים סביב ערכים
            string[] values = SplitCsvLine(line);

            string equipment = idxEquipment < values.Length
                ? values[idxEquipment].Trim() : "";

            if (string.IsNullOrWhiteSpace(equipment)) continue;

            if (!int.TryParse(
                idxPosition < values.Length
                    ? values[idxPosition].Trim() : "",
                out int startPosition) || startPosition <= 0)
            {
                System.Diagnostics.Debug.WriteLine(
                    $"[RackExcel] CSV row {i + 1}: " +
                    $"invalid StartPosition, skipping");
                continue;
            }

            int sizeUnits = 1;
            if (idxSize >= 0 && idxSize < values.Length)
                int.TryParse(values[idxSize].Trim(), out sizeUnits);
            if (sizeUnits <= 0) sizeUnits = 1;

            string type = idxType >= 0 && idxType < values.Length
                ? values[idxType].Trim()
                : DetermineEquipmentType(equipment);

            if (string.IsNullOrEmpty(type))
                type = DetermineEquipmentType(equipment);

            result.Add(new EquipmentItem
            {
                Equipment     = equipment,
                StartPosition = startPosition,
                SizeUnits     = sizeUnits,
                Type          = type
            });
        }

        return result;
    }

    /// <summary>
    /// קריאת ציודים מקובץ Excel.
    /// תומך בפורמט טבלאי ובפורמט מבנה ארון.
    /// </summary>
    private List<EquipmentItem> ParseRackEquipmentFromExcel(
        string filePath,
        string rackId,
        string rackDisplayName)
    {
        using var helper = new OfficeInteropHelper(
            OfficeInteropHelper.OfficeApplication.Excel);

        var workbook = helper.OpenWorkbook(filePath);
        var worksheet = helper.GetWorksheet(1);

        dynamic usedRange = worksheet.UsedRange;

        int rowCount = usedRange.Row + usedRange.Rows.Count - 1;
        int colCount = usedRange.Column + usedRange.Columns.Count - 1;

        var headers = new Dictionary<string, int>(
            StringComparer.OrdinalIgnoreCase);

        for (int col = 1; col <= colCount; col++)
        {
            string header = worksheet.Cells[1, col]
                ?.Value?.ToString()?.Trim() ?? "";

            if (!string.IsNullOrEmpty(header))
                headers[header] = col;
        }

        int colEquipment = FindHeaderCol(
            headers, "Equipment", "Name", "שם ציוד", "ציוד");

        int colPosition = FindHeaderCol(
            headers, "StartPosition", "Position", "U", "מיקום");

        // פורמט טבלאי קיים
        if (colEquipment > 0 && colPosition > 0)
        {
            return ParseRackEquipmentTable(
                worksheet, rowCount, headers,
                colEquipment, colPosition);
        }

        // פורמט ויזואלי של ארון
        return ParseRackEquipmentLayout(
            worksheet,
            rowCount,
            colCount,
            rackId,
            rackDisplayName);
    }

    /// <summary>
    /// הפורמט הטבלאי הקיים.
    /// </summary>
    private List<EquipmentItem> ParseRackEquipmentTable(
        dynamic worksheet,
        int rowCount,
        Dictionary<string, int> headers,
        int colEquipment,
        int colPosition)
    {
        var result = new List<EquipmentItem>();

        int colSize = FindHeaderCol(
            headers, "SizeUnits", "Size", "Units", "גודל");

        int colType = FindHeaderCol(
            headers, "Type", "סוג");

        for (int row = 2; row <= rowCount; row++)
        {
            string equipment = worksheet.Cells[row, colEquipment]
                ?.Value?.ToString()?.Trim() ?? "";

            if (string.IsNullOrWhiteSpace(equipment))
                continue;

            string posStr = worksheet.Cells[row, colPosition]
                ?.Value?.ToString()?.Trim() ?? "";

            if (!int.TryParse(posStr, out int startPosition) ||
                startPosition <= 0)
                continue;

            int sizeUnits = 1;

            if (colSize > 0)
            {
                string sizeStr = worksheet.Cells[row, colSize]
                    ?.Value?.ToString()?.Trim() ?? "";

                if (!int.TryParse(sizeStr, out sizeUnits) ||
                    sizeUnits <= 0)
                    sizeUnits = 1;
            }

            // אחרי קריאת sizeUnits מהעמודה הרגילה, הוסף:
            if (sizeUnits == 1 && colSize > 0)
            {
                // נסה לקרוא מתא ממוזג
                dynamic sizeCell = worksheet.Cells[row, colSize];
                bool sizeMerged = false;
                try { sizeMerged = Convert.ToBoolean(sizeCell.MergeCells); }
                catch { }
                
                if (sizeMerged)
                {
                    dynamic mergeArea = sizeCell.MergeArea;
                    sizeUnits = mergeArea.Rows.Count;
                }
            }

            string type = colType > 0
                ? worksheet.Cells[row, colType]
                    ?.Value?.ToString()?.Trim() ?? ""
                : "";

            if (string.IsNullOrWhiteSpace(type))
                type = DetermineEquipmentType(equipment);

            result.Add(new EquipmentItem
            {
                Equipment = equipment,
                StartPosition = startPosition,
                SizeUnits = sizeUnits,
                Type = type
            });
        }

        return result;
    }


    /// <summary>
    /// קריאת Excel במבנה ארון.
    /// תומך בתאים ממוזגים ובמספרי U יורדים.
    /// </summary>
    private List<EquipmentItem> ParseRackEquipmentLayout(
        dynamic worksheet,
        int rowCount,
        int colCount,
        string rackId,
        string rackDisplayName)
    {
        var result = new List<EquipmentItem>();

        int unitCol = 0;
        int equipmentCol = 0;
        int firstDataRow = 0;

        // חיפוש זוג עמודות:
        // עמודת U ולצדה עמודת ציוד.
        for (int col = 1; col < colCount; col++)
        {
            for (int row = 1; row < Math.Min(rowCount, 15); row++)
            {
                if (!TryGetRackU(
                    worksheet.Cells[row, col]?.Value,
                    out int currentU))
                    continue;

                if (!TryGetRackU(
                    worksheet.Cells[row + 1, col]?.Value,
                    out int nextU))
                    continue;

                if (currentU - nextU != 1)
                    continue;

                unitCol = col;
                equipmentCol = col + 1;
                firstDataRow = row;
                break;
            }

            if (unitCol > 0)
                break;
        }

        if (unitCol == 0)
        {
            throw new InvalidDataException(
                "לא זוהה מבנה ארון תקין. " +
                "נדרשת עמודת מספרי U יורדים ולצדה עמודת ציוד.");
        }

        // כאשר יש כמה ארונות בגיליון,
        // בחר את העמודה המתאימה לארון הנבחר.
        var rackColumns = new List<(int UnitCol, int EquipmentCol, int FirstRow)>();

        for (int col = 1; col < colCount; col++)
        {
            for (int row = 1; row < Math.Min(rowCount, 15); row++)
            {
                int u1 = 0;
                int u2 = 0;

                bool validU1 = TryGetRackU(
                    worksheet.Cells[row, col]?.Value,
                    out u1);

                bool validU2 = TryGetRackU(
                    worksheet.Cells[row + 1, col]?.Value,
                    out u2);

                if (validU1 && validU2 && u1 - u2 == 1)
                {
                    rackColumns.Add((col, col + 1, row));
                    break;
                }
            }
        }

        if (rackColumns.Count > 1)
        {
            var matchingColumns = rackColumns.Where(candidate =>
            {
                for (int row = 1; row < candidate.FirstRow; row++)
                {
                    string title = worksheet.Cells[
                        row, candidate.EquipmentCol]
                        ?.Value?.ToString()?.Trim() ?? "";

                    if (string.Equals(title, rackId,
                            StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(title, rackDisplayName,
                            StringComparison.OrdinalIgnoreCase))
                        return true;
                }

                return false;
            }).ToList();

            if (matchingColumns.Count != 1)
            {
                throw new InvalidDataException(
                    "הקובץ מכיל מספר ארונות, אך לא נמצאה " +
                    "כותרת ייחודית התואמת לארון שנבחר.");
            }

            var selected = matchingColumns[0];

            unitCol = selected.UnitCol;
            equipmentCol = selected.EquipmentCol;
            firstDataRow = selected.FirstRow;
        }

        // מיפוי שורות למספרי U
        var rowToU = new Dictionary<int, int>();

        for (int row = firstDataRow; row <= rowCount; row++)
        {
            if (TryGetRackU(
                worksheet.Cells[row, unitCol]?.Value,
                out int u))
            {
                rowToU[row] = u;
            }
        }

        if (rowToU.Count == 0)
            throw new InvalidDataException("לא נמצאו מספרי U תקינים.");

        var processedRows = new HashSet<int>();

        foreach (var entry in rowToU.OrderBy(x => x.Key))
        {
            int row = entry.Key;
            int topU = entry.Value;

            if (processedRows.Contains(row))
                continue;

            dynamic cell = worksheet.Cells[row, equipmentCol];

            string equipment = cell?.Value?.ToString()?.Trim() ?? "";
            if (string.IsNullOrWhiteSpace(equipment))
                continue;

            int sizeUnits = 1;

            // זיהוי תאים ממוזגים
            bool isMerged = false;
            try { isMerged = Convert.ToBoolean(cell.MergeCells); }
            catch { isMerged = false; }

            if (isMerged)
            {
                dynamic mergeArea = cell.MergeArea;
                int mergeFirstRow = mergeArea.Row;
                int mergeRowCount = mergeArea.Rows.Count;

                if (row != mergeFirstRow)
                    continue;

                sizeUnits = mergeRowCount;

                for (int r = mergeFirstRow; r < mergeFirstRow + mergeRowCount; r++)
                    processedRows.Add(r);
            }
            // ───── תיקון: בדיקת צבע/מסגרת לזיהוי המשך אמיתי של ציוד ─────
            else
            {
                processedRows.Add(row);
                int checkRow = row + 1;
                while (checkRow <= rowCount)
                {
                    if (!rowToU.ContainsKey(checkRow)) break;
                    if (rowToU[checkRow] != topU - (checkRow - row)) break;
                    
                    string nextCellVal = worksheet.Cells[checkRow, equipmentCol]
                        ?.Value?.ToString()?.Trim() ?? "";
                    if (!string.IsNullOrWhiteSpace(nextCellVal)) break;
                    
                    // ── תיקון: בדוק אם יש מסגרת בין התאים ──
                    // אם יש מסגרת תחתונה לתא הנוכחי → הציוד מסתיים כאן
                    bool hasBorderBetween = false;
                    try
                    {
                        dynamic currentCell = worksheet.Cells[row, equipmentCol];
                        dynamic bottomBorder = currentCell.Borders[9]; // xlEdgeBottom
                        if (bottomBorder.LineStyle != -4142) // -4142 = xlLineStyleNone
                            hasBorderBetween = true;
                    }
                    catch { }
                    
                    if (hasBorderBetween) break;
                    
                    // ── תיקון: בדוק צבע רקע - אם השורה הריקה צבעה שונה → ציוד נפרד ──
                    try
                    {
                        dynamic currentCellColor = worksheet.Cells[row, equipmentCol].Interior;
                        dynamic nextCellColor = worksheet.Cells[checkRow, equipmentCol].Interior;
                        
                        int currentArgb = Convert.ToInt32(currentCellColor.Color);
                        int nextArgb = Convert.ToInt32(nextCellColor.Color);
                        
                        // אם הצבעים שונים → שורה ריקה עם צבע שונה = ציוד אחר
                        if (currentArgb != nextArgb &&
                            nextArgb != System.Drawing.ColorTranslator.ToOle(System.Drawing.Color.White))
                            break;
                    }
                    catch { }
                    
                    sizeUnits++;
                    processedRows.Add(checkRow);
                    checkRow++;
                }
            }

            int bottomU = topU - sizeUnits + 1;

            if (bottomU < 1)
            {
                throw new InvalidDataException(
                    $"הציוד '{equipment}' חורג מתחת ל-U1.");
            }

            // ודא שמספרי U רציפים בכל שטח הציוד
            for (int offset = 0; offset < sizeUnits; offset++)
            {
                int expectedRow = row + offset;
                int expectedU = topU - offset;

                if (!rowToU.TryGetValue(expectedRow, out int actualU) ||
                    actualU != expectedU)
                {
                    throw new InvalidDataException(
                        $"רצף U לא תקין עבור '{equipment}' " +
                        $"באזור U{bottomU}-U{topU}.");
                }
            }

            result.Add(new EquipmentItem
            {
                Equipment = equipment,
                StartPosition = bottomU,
                SizeUnits = sizeUnits,
                Type = DetermineEquipmentType(equipment)
            });
        }

        return result
            .OrderBy(x => x.StartPosition)
            .ToList();
    }

    /// <summary>
    /// המרת ערך תא למספר U.
    /// תומך ב-52, U52 ובערכים מספריים.
    /// </summary>
    private bool TryGetRackU(object value, out int u)
    {
        u = 0;

        if (value == null)
            return false;

        string text = value.ToString()?.Trim() ?? "";

        if (string.IsNullOrWhiteSpace(text))
            return false;

        text = Regex.Replace(
            text,
            @"^[Uu]\s*-?\s*",
            "");

        if (int.TryParse(text, out u))
            return u > 0;

        if (double.TryParse(text, out double numeric) &&
            numeric > 0 &&
            numeric == Math.Truncate(numeric) &&
            numeric <= int.MaxValue)
        {
            u = (int)numeric;
            return true;
        }

        return false;
    }

    /// <summary>
    /// בדיקת חפיפות פנימיות ברשימת ציודים מהקובץ
    /// </summary>
    private string? ValidateNoInternalOverlaps(
        List<EquipmentItem> items, string rackId)
    {
        var sorted = items
            .OrderBy(i => i.StartPosition)
            .ToList();

        for (int i = 0; i < sorted.Count - 1; i++)
        {
            var current = sorted[i];
            var next    = sorted[i + 1];

            int currentEnd = current.StartPosition +
                            current.SizeUnits - 1;

            if (currentEnd >= next.StartPosition)
            {
                return $"חפיפה בין ציודים בקובץ: " +
                    $"\"{current.Equipment}\" " +
                    $"(U{current.StartPosition}–U{currentEnd}) " +
                    $"חופף עם " +
                    $"\"{next.Equipment}\" " +
                    $"(U{next.StartPosition})";
            }
        }

        return null; // אין חפיפות
    }

    /// <summary>
    /// דריסת ארון בקובץ קאש של אתר דינמי
    /// </summary>
    private void OverwriteRackInLayoutCache(
        string dcType,
        string rackId,
        List<EquipmentItem> newItems)
    {
        string cacheFilePath = DataCenterCacheFilePath(dcType);

        // טען קאש קיים או צור חדש
        Dictionary<string, List<JsonElement>> racksDataRaw;

        if (System.IO.File.Exists(cacheFilePath))
        {
            try
            {
                string existingJson =
                    System.IO.File.ReadAllText(cacheFilePath);
                racksDataRaw = JsonSerializer
                    .Deserialize<Dictionary<string, List<JsonElement>>>(
                        existingJson,
                        new JsonSerializerOptions
                        {
                            PropertyNameCaseInsensitive = true
                        })
                    ?? new Dictionary<string, List<JsonElement>>();
            }
            catch
            {
                racksDataRaw =
                    new Dictionary<string, List<JsonElement>>();
            }
        }
        else
        {
            racksDataRaw =
                new Dictionary<string, List<JsonElement>>();
        }

        // ── המר EquipmentItem → JsonElement לשמירה עקבית ──
        var newJsonItems = new List<JsonElement>();

        foreach (var item in newItems)
        {
            string itemJson = JsonSerializer.Serialize(new
            {
                startPosition = item.StartPosition,
                size_units    = item.SizeUnits,
                equipment     = item.Equipment,
                type          = item.Type
            });

            newJsonItems.Add(
                JsonSerializer.Deserialize<JsonElement>(itemJson));
        }

        // דרוס את הארון
        racksDataRaw[rackId] = newJsonItems;

        WriteJsonAtomic(cacheFilePath, racksDataRaw);

        System.Diagnostics.Debug.WriteLine(
            $"[RackExcel] Layout cache updated: " +
            $"rack={rackId}, dc={dcType}, " +
            $"items={newItems.Count}");
    }

    // ── עזרים פרטיים ──────────────────────────────────────────

    /// <summary>
    /// מציאת אינדקס עמודה ברשימת כותרות CSV (0-based)
    /// </summary>
    private int FindColumnIndex(
        string[] headers, params string[] candidates)
    {
        foreach (string candidate in candidates)
        {
            for (int i = 0; i < headers.Length; i++)
            {
                if (string.Equals(headers[i], candidate,
                    StringComparison.OrdinalIgnoreCase))
                    return i;
            }
        }
        return -1;
    }

    /// <summary>
    /// מציאת מספר עמודה ב-Dictionary של כותרות Excel (1-based)
    /// </summary>
    private int FindHeaderCol(
        Dictionary<string, int> headers,
        params string[] candidates)
    {
        foreach (string candidate in candidates)
        {
            if (headers.TryGetValue(candidate, out int col))
                return col;
        }
        return -1;
    }

    /// <summary>
    /// פיצול שורת CSV תוך טיפול בגרשיים
    /// </summary>
    private string[] SplitCsvLine(string line)
    {
        var result  = new List<string>();
        bool inQuote = false;
        var  current = new System.Text.StringBuilder();

        foreach (char ch in line)
        {
            if (ch == '"')
            {
                inQuote = !inQuote;
            }
            else if (ch == ',' && !inQuote)
            {
                result.Add(current.ToString());
                current.Clear();
            }
            else
            {
                current.Append(ch);
            }
        }

        result.Add(current.ToString());
        return result.ToArray();
    }

    private void MoveConnectionsFile(
        string dataCenterType,
        string sourceRackId,    int sourcePosition,
        string sourceEquipment,
        string targetRackId,    int targetPosition,
        string targetEquipment)
    {
        // ── העברת קובץ חיבורים ──
        string oldConnPath = Path.Combine(_connectionsFolderPath,
            $"connections_{dataCenterType}_{sourceRackId}_{sourcePosition}.json");

        if (!System.IO.File.Exists(oldConnPath))
        {
            // ניסיון עם שם ישן (תאימות לאחור)
            string sanitized = new string(sourceEquipment
                .Select(c => char.IsLetterOrDigit(c) ||
                    c == ' ' || c == '-' || c == '_' ? c : '_').ToArray());
            oldConnPath = Path.Combine(_connectionsFolderPath,
                $"connections_{dataCenterType}_{sourceRackId}_{sanitized}.json");
        }

        if (System.IO.File.Exists(oldConnPath))
        {
            string newConnPath = Path.Combine(_connectionsFolderPath,
                $"connections_{dataCenterType}_{targetRackId}_{targetPosition}.json");

            string json;
            using (var fs = new FileStream(oldConnPath,
                FileMode.Open, FileAccess.Read, FileShare.Read))
            using (var reader = new StreamReader(fs))
            {
                json = reader.ReadToEnd();
            }

            System.IO.File.WriteAllText(newConnPath, json);
            System.IO.File.Delete(oldConnPath);

            var connections = ReadConnectionsFlexible(json);

            if (connections != null)
            {
                CreateReverseConnections(
                    connections, dataCenterType,
                    targetRackId, targetEquipment, targetPosition);
            }
        }

        // ── העברת קובץ הזנות חשמל ──
        string oldFeedsPath = GetPowerFeedsFilePath(
            dataCenterType, sourceRackId, sourcePosition);

        if (System.IO.File.Exists(oldFeedsPath))
        {
            string newFeedsPath = GetPowerFeedsFilePath(
                dataCenterType, targetRackId, targetPosition);

            string feedsJson;
            using (var fs = new FileStream(oldFeedsPath,
                FileMode.Open, FileAccess.Read, FileShare.Read))
            using (var reader = new StreamReader(fs))
            {
                feedsJson = reader.ReadToEnd();
            }

            System.IO.File.WriteAllText(newFeedsPath, feedsJson);
            System.IO.File.Delete(oldFeedsPath);
        }
    }

    /// <summary>
    /// החלפת ציודים בין שני ארונות - ארון א → ב וארון ב → א
    /// </summary>
    [HttpPost]
    public IActionResult SwapRacks([FromBody] SwapRacksRequest request)
    {
        try
        {
            if (string.IsNullOrEmpty(request.RackAId)         ||
                string.IsNullOrEmpty(request.RackBId)         ||
                string.IsNullOrEmpty(request.DataCenterTypeA) ||
                string.IsNullOrEmpty(request.DataCenterTypeB))
            {
                return BadRequest(new { success = false,
                    error = "Missing required parameters" });
            }

            if (string.Equals(request.RackAId, request.RackBId,
                    StringComparison.OrdinalIgnoreCase) &&
                string.Equals(request.DataCenterTypeA, request.DataCenterTypeB,
                    StringComparison.OrdinalIgnoreCase))
            {
                return BadRequest(new { success = false,
                    error = "ארון א וארון ב זהים" });
            }

            // טעינת נתוני אתר A
            var racksDataA = LoadRacksDataFromExcel(request.DataCenterTypeA);

            if (!racksDataA.TryGetValue(request.RackAId, out var rackAData))
                rackAData = new List<object>();

            // טעינת נתוני אתר B
            Dictionary<string, List<object>> racksDataB;
            List<object> rackBData;

            bool isSameSite = string.Equals(
                request.DataCenterTypeA, request.DataCenterTypeB,
                StringComparison.OrdinalIgnoreCase);

            if (isSameSite)
            {
                racksDataB = racksDataA;
            }
            else
            {
                racksDataB = LoadRacksDataFromExcel(request.DataCenterTypeB);
            }

            if (!racksDataB.TryGetValue(request.RackBId, out rackBData))
                rackBData = new List<object>();

            // ── ביצוע ה-SWAP ──
            // שמור עותקים
            var tempA = new List<object>(rackAData);
            var tempB = new List<object>(rackBData);

            // ארון A מקבל את תוכן B
            racksDataA[request.RackAId] = tempB;

            // ארון B מקבל את תוכן A
            racksDataB[request.RackBId] = tempA;

            // שמירה
            SaveRacksData(request.DataCenterTypeA, racksDataA);

            if (!isSameSite)
            {
                SaveRacksData(request.DataCenterTypeB, racksDataB);
            }

            string rackADisplay = GetRackDisplayName(request.RackAId, request.DataCenterTypeA);
            string rackBDisplay = GetRackDisplayName(request.RackBId, request.DataCenterTypeB);

            return Ok(new {
                success = true,
                rackACount = tempB.Count,  // מה ש-A קיבל
                rackBCount = tempA.Count,  // מה ש-B קיבל
                message = $"הארונות הוחלפו בהצלחה: {rackADisplay} ↔ {rackBDisplay}"
            });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// בניית נתיב קובץ הזנות חשמל
    /// </summary>
    private string GetPowerFeedsFilePath(
        string dataCenterType, string rackId, int startPosition)
    {
        // וידוא שתיקיית connections קיימת
        Directory.CreateDirectory(_connectionsFolderPath);

        return Path.Combine(
            _connectionsFolderPath,
            $"powerfeeds_{dataCenterType}_{rackId}_{startPosition}.json");
    }

    // Helper method to safely extract string property from various object types
    private string GetStringProperty(object obj, string propertyName)
    {
        if (obj is JsonElement jsonElement)
        {
            // נסה עם השם המקורי
            if (jsonElement.TryGetProperty(propertyName, out JsonElement propElement))
            {
                return propElement.GetString() ?? string.Empty;
            }
            
            // נסה עם אות ראשונה גדולה
            string capitalizedName = char.ToUpper(propertyName[0]) + propertyName.Substring(1);
            if (jsonElement.TryGetProperty(capitalizedName, out propElement))
            {
                return propElement.GetString() ?? string.Empty;
            }
            
            // נסה עם שם חלופי
            if (propertyName == "equipment" && jsonElement.TryGetProperty("Equipment", out propElement))
            {
                return propElement.GetString() ?? string.Empty;
            }
            
            return string.Empty;
        }
        else if (obj is IDictionary<string, object> dict)
        {
            // נסה עם השם המקורי
            if (dict.TryGetValue(propertyName, out object value) && value != null)
            {
                return value.ToString() ?? string.Empty;
            }
            
            // נסה עם אות ראשונה גדולה
            string capitalizedName = char.ToUpper(propertyName[0]) + propertyName.Substring(1);
            if (dict.TryGetValue(capitalizedName, out value) && value != null)
            {
                return value.ToString() ?? string.Empty;
            }
            
            // נסה עם שם חלופי
            if (propertyName == "equipment" && dict.TryGetValue("Equipment", out value) && value != null)
            {
                return value.ToString() ?? string.Empty;
            }
            
            return string.Empty;
        }
        else
        {
            // נסה להשתמש ב-reflection
            try
            {
                // נסה עם השם המקורי
                var prop = obj.GetType().GetProperty(propertyName);
                if (prop != null)
                {
                    var value = prop.GetValue(obj);
                    return value?.ToString() ?? string.Empty;
                }
                
                // נסה עם אות ראשונה גדולה
                string capitalizedName = char.ToUpper(propertyName[0]) + propertyName.Substring(1);
                prop = obj.GetType().GetProperty(capitalizedName);
                if (prop != null)
                {
                    var value = prop.GetValue(obj);
                    return value?.ToString() ?? string.Empty;
                }
                
                // נסה עם שם חלופי
                if (propertyName == "equipment")
                {
                    prop = obj.GetType().GetProperty("Equipment");
                    if (prop != null)
                    {
                        var value = prop.GetValue(obj);
                        return value?.ToString() ?? string.Empty;
                    }
                }
            }
            catch { }
            
            // נסה להשתמש ב-dynamic
            try
            {
                dynamic dynamicObj = obj;
                return dynamicObj[propertyName]?.ToString() ?? string.Empty;
            }
            catch { }
            
            return string.Empty;
        }
    }

    [HttpDelete]
    public IActionResult RemoveEquipment(
        [FromBody] RemoveEquipmentRequest request)
    {
        try
        {
            if (string.IsNullOrEmpty(request.RackId)         ||
                string.IsNullOrEmpty(request.DataCenterType) ||
                request.StartPosition <= 0                   ||
                string.IsNullOrEmpty(request.Equipment))
            {
                return BadRequest(new { success = false,
                    error = "Missing required parameters" });
            }

            // ─── תיקון: אתרים דינמיים ────────────────────────────
            bool isLayoutDC = request.DataCenterType
                .StartsWith("layout:", StringComparison.OrdinalIgnoreCase);

            if (!isLayoutDC)
            {
                // ─── אתר קלאסי: הקוד המקורי ───
                var racksData = LoadRacksDataFromExcel(request.DataCenterType);

                if (!racksData.TryGetValue(request.RackId, out var rackData))
                    return NotFound(new { success = false,
                        error = $"Rack {request.RackId} not found" });

                int indexToRemove = -1;
                for (int i = 0; i < rackData.Count; i++)
                {
                    int    startPos  = GetIntProperty(rackData[i], "startPosition");
                    string equipName = GetStringProperty(rackData[i], "equipment");

                    if (startPos == request.StartPosition &&
                        string.Equals(equipName, request.Equipment,
                            StringComparison.OrdinalIgnoreCase))
                    {
                        indexToRemove = i;
                        break;
                    }
                }

                if (indexToRemove < 0)
                    return NotFound(new { success = false,
                        error = "Equipment not found" });

                rackData.RemoveAt(indexToRemove);
                SaveRacksData(request.DataCenterType, racksData);
            }
            else
            {
                // ─── אתר דינמי: עדכון קובץ קאש ───────────────────
                string cacheFilePath =
                    DataCenterCacheFilePath(request.DataCenterType);

                if (System.IO.File.Exists(cacheFilePath))
                {
                    try
                    {
                        string cacheJson =
                            System.IO.File.ReadAllText(cacheFilePath);

                        var racksDataDynamic =
                            JsonSerializer.Deserialize<
                                Dictionary<string, List<JsonElement>>>(
                                cacheJson,
                                new JsonSerializerOptions
                                {
                                    PropertyNameCaseInsensitive = true
                                });

                        if (racksDataDynamic != null &&
                            racksDataDynamic.TryGetValue(
                                request.RackId, out var rackListDynamic))
                        {
                            rackListDynamic.RemoveAll(elem =>
                            {
                                int    pos = 0;
                                string nm  = "";

                                if (elem.TryGetProperty(
                                    "startPosition", out var p1) ||
                                    elem.TryGetProperty(
                                    "StartPosition", out p1))
                                    p1.TryGetInt32(out pos);

                                if (elem.TryGetProperty(
                                    "equipment", out var e1) ||
                                    elem.TryGetProperty(
                                    "Equipment", out e1))
                                    nm = e1.GetString() ?? "";

                                return pos == request.StartPosition &&
                                    string.Equals(nm, request.Equipment,
                                        StringComparison.OrdinalIgnoreCase);
                            });

                            WriteJsonAtomic(cacheFilePath, racksDataDynamic);
                        }
                    }
                    catch (Exception ex)
                    {
                        System.Diagnostics.Debug.WriteLine(
                            $"[Remove] Layout cache error: {ex.Message}");
                    }
                }
            }

            // ─── מחיקת קובץ חיבורים (משותף לשני סוגי האתרים) ───
            string connPath = Path.Combine(_connectionsFolderPath,
                $"connections_{request.DataCenterType}_" +
                $"{request.RackId}_{request.StartPosition}.json");

            if (System.IO.File.Exists(connPath))
                System.IO.File.Delete(connPath);

            // ─── מחיקת קובץ הזנות חשמל ───
            string feedsPath = GetPowerFeedsFilePath(
                request.DataCenterType,
                request.RackId,
                request.StartPosition);

            if (System.IO.File.Exists(feedsPath))
                System.IO.File.Delete(feedsPath);

            return Ok(new { success = true,
                message = "Equipment removed successfully" });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    private (string Reason, string Error)? GetUPlacementError(
        string rackId,
        string dataCenterType,
        int startPosition,
        int sizeUnits,
        List<object> currentRackData = null,
        int originalStartPosition = 0,
        string originalEquipment = null)
    {
        int capacity = _roomLayouts.GetUSize(rackId);
        int endPosition = startPosition + sizeUnits - 1;
        string rackName = GetRackDisplayName(rackId, dataCenterType);

        if (startPosition < 1 || sizeUnits <= 0 || endPosition > capacity)
        {
            return ("overflow",
                $"הציוד חורג מגודל הארון ({capacity}U): מיקום U{startPosition}–U{endPosition} בארון {rackName} אינו בטווח 1–{capacity}");
        }

        if (!IsUPositionAvailable(
                rackId, dataCenterType, startPosition, sizeUnits,
                currentRackData, originalStartPosition, originalEquipment))
        {
            return ("occupied",
                $"מיקום U{startPosition}–U{endPosition} בארון {rackName} תפוס");
        }

        return null;
    }

    private bool IsUPositionAvailable(
        string rackId, 
        string dataCenterType, 
        int startPosition,      // U תחתון
        int sizeUnits, 
        List<object> currentRackData = null, 
        int originalStartPosition = 0, 
        string originalEquipment = null)
    {
        try
        {
            // Calculate the range of U positions needed
            // startPosition = U תחתון, endPosition = U עליון
            int endPosition = startPosition + sizeUnits - 1;

            // בדיקת גבולות ארון
            int capacity = _roomLayouts.GetUSize(rackId);
            if (startPosition < 1 || endPosition > capacity || sizeUnits <= 0)
            {
                return false;
            }

            // Load rack data if not provided
            var rackData = currentRackData;
            if (rackData == null)
            {
                var racksData = LoadRacksDataFromExcel(dataCenterType);
                if (!racksData.TryGetValue(rackId, out rackData))
                {
                    // If rack doesn't exist, positions are available
                    return true;
                }
            }

            // Check if any equipment overlaps with the requested range
            foreach (var equipmentObj in rackData)
            {
                // Extract properties safely from JsonElement or dynamic object
                int equipStartPos = GetIntProperty(equipmentObj, "startPosition"); // U תחתון
                string equipName  = GetStringProperty(equipmentObj, "equipment");

                // Skip the original equipment we're editing
                if (originalStartPosition > 0 
                    && equipStartPos == originalStartPosition 
                    && !string.IsNullOrEmpty(originalEquipment) 
                    && string.Equals(equipName, originalEquipment, 
                                    StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                int equipSize   = GetIntProperty(equipmentObj, "size_units");
                if (equipSize <= 0) equipSize = 1;

                int equipEndPos = equipStartPos + equipSize - 1; // U עליון

                // חפיפה: [startPosition..endPosition] חופף [equipStartPos..equipEndPos]
                // חפיפה קיימת כאשר: start <= equipEnd AND end >= equipStart
                bool overlaps = startPosition <= equipEndPos && endPosition >= equipStartPos;

                if (overlaps)
                {
                    System.Diagnostics.Debug.WriteLine(
                        $"Overlap found: new=[{startPosition}-{endPosition}] " +
                        $"vs existing=[{equipStartPos}-{equipEndPos}] ({equipName})");
                    return false;
                }
            }

            return true;
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"Error checking U positions: {ex.Message}");
            throw;
        }
    }

    private string GetCompletionStatusFilePath(
    string dataCenterType, string rackId, int startPosition)
    {
        Directory.CreateDirectory(_connectionsFolderPath);
        return Path.Combine(
            _connectionsFolderPath,
            $"status_{dataCenterType}_{rackId}_{startPosition}.json");
    }

    /// <summary>
    /// שמירת סטטוס "הושלם" לטבלה שלמה (חיבורים או חשמל)
    /// </summary>
    [HttpPost]
    public IActionResult SetCompletionStatus(
        [FromBody] CompletionStatusRequest request)
    {
        try
        {
            if (string.IsNullOrEmpty(request.RackId)         ||
                string.IsNullOrEmpty(request.DataCenterType) ||
                request.StartPosition <= 0                   ||
                string.IsNullOrEmpty(request.TableType))
            {
                return BadRequest(new
                {
                    success = false,
                    error   = "חסרים פרמטרים נדרשים"
                });
            }

            string statusFilePath = GetCompletionStatusFilePath(
                request.DataCenterType,
                request.RackId,
                request.StartPosition);

            // ── קרא סטטוס קיים אם יש ──
            CompletionStatus status;
            if (System.IO.File.Exists(statusFilePath))
            {
                try
                {
                    string existingJson =
                        System.IO.File.ReadAllText(statusFilePath);
                    status = JsonSerializer.Deserialize<CompletionStatus>(
                        existingJson,
                        new JsonSerializerOptions
                        {
                            PropertyNameCaseInsensitive = true
                        }) ?? new CompletionStatus();
                }
                catch
                {
                    status = new CompletionStatus();
                }
            }
            else
            {
                status = new CompletionStatus();
            }

            // ── עדכן לפי סוג הטבלה ──
            string username = GetCurrentUsername();

            if (request.TableType == "connections")
            {
                status.ConnectionsCompleted   = request.IsCompleted;
                status.ConnectionsCompletedAt = request.IsCompleted
                    ? DateTime.UtcNow.ToString("o") : null;
                status.ConnectionsCompletedBy = request.IsCompleted
                    ? username : null;
            }
            else if (request.TableType == "powerfeeds")
            {
                status.PowerFeedsCompleted   = request.IsCompleted;
                status.PowerFeedsCompletedAt = request.IsCompleted
                    ? DateTime.UtcNow.ToString("o") : null;
                status.PowerFeedsCompletedBy = request.IsCompleted
                    ? username : null;
            }
            else
            {
                return BadRequest(new
                {
                    success = false,
                    error   = "סוג טבלה לא תקין"
                });
            }

            WriteJsonAtomic(statusFilePath, status);

            return Ok(new
            {
                success = true,
                status,
                message = request.IsCompleted
                    ? (request.TableType == "connections"
                        ? "טבלת החיבורים סומנה כהושלמה"
                        : "טבלת החשמל סומנה כהושלמה")
                    : "הסימון הוסר"
            });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// קבלת סטטוס "הושלם" לציוד ספציפי
    /// </summary>
    [HttpGet]
    public IActionResult GetCompletionStatus(
        string rackId, string dataCenterType, int startPosition)
    {
        try
        {
            if (string.IsNullOrEmpty(rackId)         ||
                string.IsNullOrEmpty(dataCenterType) ||
                startPosition <= 0)
            {
                return Ok(new
                {
                    success = true,
                    status  = new CompletionStatus()
                });
            }

            string statusFilePath = GetCompletionStatusFilePath(
                dataCenterType, rackId, startPosition);

            if (!System.IO.File.Exists(statusFilePath))
            {
                return Ok(new
                {
                    success = true,
                    status  = new CompletionStatus()
                });
            }

            string json = System.IO.File.ReadAllText(statusFilePath);
            var status  = JsonSerializer.Deserialize<CompletionStatus>(
                json,
                new JsonSerializerOptions
                {
                    PropertyNameCaseInsensitive = true
                }) ?? new CompletionStatus();

            return Ok(new { success = true, status });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// קבלת כל סטטוסי ה"הושלם" לאתר - לשימוש במפת חדר השרתים
    /// </summary>
    [HttpGet]
    public IActionResult GetAllCompletionStatuses(string dataCenterType)
    {
        try
        {
            if (string.IsNullOrEmpty(dataCenterType))
                return BadRequest(new
                {
                    success = false,
                    error   = "חסר סוג חדר שרתים"
                });

            // ── מבנה תוצאה: rackId → bool (יש השלמה כלשהי) ──
            // מפושט: מחזיר רק ארונות שיש בהם לפחות ציוד אחד עם השלמה
            var result = new Dictionary<string, RackCompletionSummary>();

            string pattern = $"status_{dataCenterType}_*.json";

            if (Directory.Exists(_connectionsFolderPath))
            {
                foreach (var file in Directory.GetFiles(
                    _connectionsFolderPath, pattern))
                {
                    try
                    {
                        string fileName =
                            Path.GetFileNameWithoutExtension(file);

                        // פורמט: status_PT_B1_5
                        // הפרד: prefix=status_PT_B1  suffix=5
                        string prefix = $"status_{dataCenterType}_";
                        if (!fileName.StartsWith(prefix,
                            StringComparison.OrdinalIgnoreCase))
                            continue;

                        string rest = fileName.Substring(prefix.Length);

                        // rest = "B1_5" → פצל מהסוף
                        int lastUnderscore = rest.LastIndexOf('_');
                        if (lastUnderscore < 0) continue;

                        string rackId = rest.Substring(0, lastUnderscore);
                        string posStr = rest.Substring(lastUnderscore + 1);

                        if (!int.TryParse(posStr, out int pos) ||
                            pos <= 0)
                            continue;

                        string json =
                            System.IO.File.ReadAllText(file);
                        var status = JsonSerializer
                            .Deserialize<CompletionStatus>(json,
                                new JsonSerializerOptions
                                {
                                    PropertyNameCaseInsensitive = true
                                });

                        if (status == null) continue;

                        // ── צרף לסיכום הארון ──
                        // אין צורך ב-rackId כמפתח - כל ציוד הוא שורה נפרדת
                        string key = $"{rackId}_{pos}";

                        if (!result.ContainsKey(key))
                        {
                            result[key] = new RackCompletionSummary
                            {
                                RackId        = rackId,
                                StartPosition = pos       // ← שמור את המיקום
                            };
                        }

                        var summary = result[key];

                        if (status.ConnectionsCompleted)
                            summary.HasConnectionsCompleted = true;

                        if (status.PowerFeedsCompleted)
                            summary.HasPowerFeedsCompleted = true;

                        if (status.ConnectionsCompleted)
                            summary.HasConnectionsCompleted = true;

                        if (status.PowerFeedsCompleted)
                            summary.HasPowerFeedsCompleted = true;
                    }
                    catch { /* דלג על קבצים פגומים */ }
                }
            }

            // ── מחזיר רק ארונות שיש בהם השלמה ──
            var filtered = result.Values
                .Where(s => s.HasConnectionsCompleted ||
                            s.HasPowerFeedsCompleted)
                .ToList();

            return Ok(new { success = true, statuses = filtered });
        }
        catch (Exception ex)
        {
            return BadRequest(new
            {
                success = false,
                error   = ex.Message
            });
        }
    }

    // Helper method to safely extract int property from various object types
    private int GetIntProperty(object obj, string propertyName)
    {
        // נסה קודם עם השם המדויק
        if (obj is JsonElement jsonElement)
        {
            // נסה עם השם המקורי
            if (jsonElement.TryGetProperty(propertyName, out JsonElement propElement) && 
                propElement.TryGetInt32(out int value))
            {
                return value;
            }
            
            // נסה עם אות ראשונה גדולה
            string capitalizedName = char.ToUpper(propertyName[0]) + propertyName.Substring(1);
            if (jsonElement.TryGetProperty(capitalizedName, out propElement) && 
                propElement.TryGetInt32(out value))
            {
                return value;
            }
            
            // נסה עם שם חלופי (startPosition -> StartPosition או size_units -> SizeUnits)
            if (propertyName == "startPosition" && jsonElement.TryGetProperty("StartPosition", out propElement) && 
                propElement.TryGetInt32(out value))
            {
                return value;
            }
            else if (propertyName == "size_units" && jsonElement.TryGetProperty("SizeUnits", out propElement) && 
                propElement.TryGetInt32(out value))
            {
                return value;
            }
            else if (propertyName == "size_units" && jsonElement.TryGetProperty("sizeUnits", out propElement) && 
                propElement.TryGetInt32(out value))
            {
                return value;
            }
            
            return 0;
        }
        else if (obj is IDictionary<string, object> dict)
        {
            // נסה עם השם המקורי
            if (dict.TryGetValue(propertyName, out object value) && value != null)
            {
                return Convert.ToInt32(value);
            }
            
            // נסה עם אות ראשונה גדולה
            string capitalizedName = char.ToUpper(propertyName[0]) + propertyName.Substring(1);
            if (dict.TryGetValue(capitalizedName, out value) && value != null)
            {
                return Convert.ToInt32(value);
            }
            
            // נסה עם שם חלופי
            if (propertyName == "startPosition" && dict.TryGetValue("StartPosition", out value) && value != null)
            {
                return Convert.ToInt32(value);
            }
            else if (propertyName == "size_units" && dict.TryGetValue("SizeUnits", out value) && value != null)
            {
                return Convert.ToInt32(value);
            }
            else if (propertyName == "size_units" && dict.TryGetValue("sizeUnits", out value) && value != null)
            {
                return Convert.ToInt32(value);
            }
            
            return 0;
        }
        else
        {
            // נסה להשתמש ב-reflection
            try
            {
                // נסה עם השם המקורי
                var prop = obj.GetType().GetProperty(propertyName);
                if (prop != null)
                {
                    var val = prop.GetValue(obj);
                    return Convert.ToInt32(val);
                }
                
                // נסה עם אות ראשונה גדולה
                string capitalizedName = char.ToUpper(propertyName[0]) + propertyName.Substring(1);
                prop = obj.GetType().GetProperty(capitalizedName);
                if (prop != null)
                {
                    var val = prop.GetValue(obj);
                    return Convert.ToInt32(val);
                }
                
                // נסה עם שם חלופי
                if (propertyName == "startPosition")
                {
                    prop = obj.GetType().GetProperty("StartPosition");
                    if (prop != null)
                    {
                        var val = prop.GetValue(obj);
                        return Convert.ToInt32(val);
                    }
                }
                else if (propertyName == "size_units")
                {
                    prop = obj.GetType().GetProperty("SizeUnits");
                    if (prop != null)
                    {
                        var val = prop.GetValue(obj);
                        return Convert.ToInt32(val);
                    }
                }
            }
            catch { }
            
            // נסה להשתמש ב-dynamic
            try
            {
                dynamic dynamicObj = obj;
                return (int)dynamicObj[propertyName];
            }
            catch { }
            
            return 0;
        }
    }

    private void SaveRacksData(
    string dataCenterType,
    Dictionary<string, List<object>> racksData)
    {
        try
        {
            string cacheFilePath = DataCenterCacheFilePath(dataCenterType);

            // *** כתיבה אטומית - שמור ישירות לקאש ***
            string json = JsonSerializer.Serialize(racksData);
            string tmp  = cacheFilePath + ".tmp";
            System.IO.File.WriteAllText(tmp, json);
            System.IO.File.Move(tmp, cacheFilePath, overwrite: true);

            System.Diagnostics.Debug.WriteLine(
                $"[Cache] Saved {dataCenterType} data " +
                $"({racksData.Count} racks)");
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine(
                $"[Cache] Error saving: {ex.Message}");
            throw;
        }
    }

    [HttpGet]
    public async Task<IActionResult> GetRackMetrics(string rackId, string side = "L", int minutes = 60)
    {
        try
        {
            if (string.IsNullOrEmpty(rackId))
            {
                return BadRequest(new { success = false, error = "מזהה ארון חסר" });
            }

            // וידוא שהצד תקין
            side = side.ToUpper();
            if (side != "L" && side != "R")
            {
                side = "L"; // ברירת מחדל
            }

            // הגבלת טווח הזמן
            if (minutes <= 0 || minutes > 1440) // מקסימום 24 שעות
            {
                minutes = 60; // ברירת מחדל - שעה אחת
            }

            // קבלת מטריקות מ-Helix API
            var metrics = await GetRackMetricsFromHelixAPI(rackId, side, minutes);
            return Ok(metrics);
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = $"שגיאה בקבלת מטריקות: {ex.Message}" });
        }
    }

    [HttpGet]
    public IActionResult FindAvailableSpace(string dataCenterType, int requiredUnits)
    {
        if (string.IsNullOrEmpty(dataCenterType) || requiredUnits <= 0)
        {
            return BadRequest(new { success = false, error = "פרמטרים לא תקינים" });
        }

        try
        {
            var racksData = LoadRacksDataFromExcel(dataCenterType);
            var results = new List<object>();

            foreach (var rackEntry in racksData)
            {
                string rackId = rackEntry.Key;
                var rackItems = rackEntry.Value;

                int capacity = _roomLayouts.GetUSize(rackId);
                bool[] occupied = new bool[capacity + 1];

                foreach (var equipmentObj in rackItems)
                {
                    int startPos = GetIntProperty(equipmentObj, "startPosition"); // U תחתון
                    int size = GetIntProperty(equipmentObj, "size_units");

                    if (startPos <= 0 || size <= 0)
                        continue;

                    int endPos = startPos + size - 1; // U עליון
                    if (endPos > capacity) endPos = capacity;

                    for (int u = startPos; u <= endPos; u++)
                    {
                        if (u >= 1 && u <= capacity)
                            occupied[u] = true;
                    }
                }

                // חיפוש רצפים פנויים
                var freeRanges = new List<object>();

                for (int u = 1; u <= capacity; u++)
                {
                    // בדוק אם יש רצף של requiredUnits יחידות פנויות החל מ-u
                    if (!occupied[u])
                    {
                        bool canFit = true;
                        int endU = u + requiredUnits - 1; // U עליון

                        // בדוק שהרצף לא יוצא מגבולות הארון
                        if (endU > capacity)
                        {
                            continue;
                        }

                        // בדוק שכל היחידות בטווח פנויות
                        for (int check = u; check <= endU; check++)
                        {
                            if (occupied[check])
                            {
                                canFit = false;
                                break;
                            }
                        }

                        if (canFit)
                        {
                            freeRanges.Add(new
                            {
                                start = u,    // U תחתון
                                end = endU    // U עליון
                            });
                        }
                    }
                }

                if (freeRanges.Count > 0)
                {
                    results.Add(new
                    {
                        rackId = rackId,
                        availableRanges = freeRanges
                    });
                }
            }

            return Ok(new
            {
                success = true,
                requiredUnits,
                results
            });
        }
        catch (Exception ex)
        {
            return BadRequest(new
            {
                success = false,
                error = ex.Message
            });
        }
    }

    private async Task<RackMetricsResponse> GetRackMetricsFromHelixAPI(string rackId, string side, int minutes)
    {
        var response = new RackMetricsResponse
        {
            RackId = rackId,
            Success = false
        };

        try
        {
            // אם אנחנו במצב מקומי, החזר נתונים מדומים
            // return GenerateMockRackMetrics(rackId, side, minutes);
            
            // וידוא שיש טוקן תקף
            await EnsureValidToken();
            
            // פורמט מזהה הארון עם הצד
            var formattedRackId = rackId;
            if (!formattedRackId.EndsWith("-L") && !formattedRackId.EndsWith("-R"))
            {
                formattedRackId = $"{rackId}-{side}";
            }

            // חישוב טווח זמן - תמיד נבקש 24 שעות (1440 דקות) כדי שיהיו נתונים לכל הטווחים האפשריים
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            var startTime = now - (1440 * 60); // תמיד 24 שעות אחורה

            // הכנת הבקשה למטריקות
            var client = CreateHttpClient();
            client.DefaultRequestHeaders.Add("Authorization", $"Bearer {_jwtToken}");
            client.DefaultRequestHeaders.Add("tenantId", _helixTenantId);

            var powerUrl = $"{_helixApiBaseUrl}/tsws/monitoring/api/v1.0/graph/data?istextparam=false";
            
            // בניית גוף הבקשה
            var requestBody = new
            {
                startTime = startTime,
                endTime = now,
                dataType = 0,
                baseLines = new object[] { },
                thresholds = new object[] { },
                graphDatas = new object[] { },
                dataSets = new[]
                {
                    new
                    {
                        serverId = _helixTenantId,
                        moTypeId = "PSM_DKM_pdu",
                        monitorId = $"fa2f50c7-1cad-4f6f-ab7b-0116ec3e2354%3APSM_DKM_pdu%3A{formattedRackId}",
                        attributeId = "rPDU2DeviceStatusPower"
                    },
                    new
                    {
                        serverId = _helixTenantId,
                        moTypeId = "PSM_DKM_pdu",
                        monitorId = $"fa2f50c7-1cad-4f6f-ab7b-0116ec3e2354%3APSM_DKM_pdu%3A{formattedRackId}",
                        attributeId = "rPDU2SensorTempHumidityStatusTempC"
                    }
                },
                considerDataFromPA = true
            };

            var content = new StringContent(
                JsonSerializer.Serialize(requestBody),
                Encoding.UTF8,
                "application/json"
            );

            var metricsResponse = await client.PostAsync(powerUrl, content);
            
            if (metricsResponse.IsSuccessStatusCode)
            {
                var responseContent = await metricsResponse.Content.ReadAsStringAsync();
                
                // הדפסת התשובה לצורך debug
                System.Diagnostics.Debug.WriteLine($"Response: {responseContent}");
                
                var metricsData = JsonSerializer.Deserialize<JsonElement>(responseContent);

                // בדוק אם יש dataSeries ישירות או תחת _object
                JsonElement dataSeriesElement;
                
                if (metricsData.TryGetProperty("dataSeries", out dataSeriesElement))
                {
                    // המקרה הרגיל - dataSeries ישירות ב-root
                    ProcessDataSeries(dataSeriesElement, response);
                }
                else if (metricsData.TryGetProperty("_object", out var objectElement) && 
                        objectElement.TryGetProperty("dataSeries", out dataSeriesElement))
                {
                    // המקרה של _object.dataSeries
                    ProcessDataSeries(dataSeriesElement, response);
                }
                else
                {
                    response.Error = "לא נמצא dataSeries בתשובה";
                    System.Diagnostics.Debug.WriteLine($"Response structure: {responseContent}");
                }
            }
            else
            {
                response.Error = $"שגיאה בקבלת מטריקות: {metricsResponse.StatusCode}";
                var errorContent = await metricsResponse.Content.ReadAsStringAsync();
                System.Diagnostics.Debug.WriteLine($"Error response: {errorContent}");
            }
        }
        catch (Exception ex)
        {
            response.Error = $"שגיאה בקבלת מטריקות: {ex.Message}";
            System.Diagnostics.Debug.WriteLine($"Error getting rack metrics: {ex}");
        }

        return response;
    }

    // פונקציה עזר לעיבוד dataSeries - גרסה עם זיהוי חכם של סוגי המדדים
    private void ProcessDataSeries(JsonElement dataSeriesElement, RackMetricsResponse response)
    {
        try
        {
            int arrayLength = dataSeriesElement.GetArrayLength();
            
            for (int i = 0; i < arrayLength; i++)
            {
                var series = dataSeriesElement[i];
                bool isPowerMetric = false;
                bool isTemperatureMetric = false;

                // שלב 1: זיהוי לפי uom (הכי אמין!)
                // uom="c" = מעלות צלזיוס = טמפרטורה
                // uom="#" = יחידה פנימית = חשמל
                if (series.TryGetProperty("uom", out var uomProp))
                {
                    string uom = uomProp.GetString() ?? "";
                    System.Diagnostics.Debug.WriteLine($"Series {i} uom: '{uom}'");
                    
                    if (uom.Equals("c", StringComparison.OrdinalIgnoreCase))
                    {
                        isTemperatureMetric = true;
                    }
                    else if (uom.Equals("#", StringComparison.OrdinalIgnoreCase))
                    {
                        isPowerMetric = true;
                    }
                }

                // שלב 2: זיהוי לפי atttibuteId (שים לב - 3 t-ים!)
                if (!isPowerMetric && !isTemperatureMetric)
                {
                    // נסה את שתי הגרסאות - עם שגיאת כתיב ובלי
                    string attrId = "";
                    if (series.TryGetProperty("atttibuteId", out var attrProp1)) // 3 t-ים
                        attrId = attrProp1.GetString() ?? "";
                    else if (series.TryGetProperty("attributeId", out var attrProp2)) // 2 t-ים
                        attrId = attrProp2.GetString() ?? "";
                        
                    System.Diagnostics.Debug.WriteLine($"Series {i} attrId: '{attrId}'");

                    if (attrId.IndexOf("Temp", StringComparison.OrdinalIgnoreCase) >= 0)
                        isTemperatureMetric = true;
                    else if (attrId.IndexOf("Power", StringComparison.OrdinalIgnoreCase) >= 0)
                        isPowerMetric = true;
                }

                // שלב 3: זיהוי לפי name
                if (!isPowerMetric && !isTemperatureMetric)
                {
                    if (series.TryGetProperty("name", out var nameProp))
                    {
                        string name = nameProp.GetString() ?? "";
                        System.Diagnostics.Debug.WriteLine($"Series {i} name: '{name}'");
                        
                        if (name.IndexOf("Temp", StringComparison.OrdinalIgnoreCase) >= 0)
                            isTemperatureMetric = true;
                        else if (name.IndexOf("Power", StringComparison.OrdinalIgnoreCase) >= 0)
                            isPowerMetric = true;
                    }
                }

                System.Diagnostics.Debug.WriteLine(
                    $"Series {i}: isPower={isPowerMetric}, isTemp={isTemperatureMetric}");

                // עיבוד הנתונים
                if (series.TryGetProperty("graphDataPoints", out var dataPoints))
                {
                    if (isPowerMetric || isTemperatureMetric)
                    {
                        ProcessDataPoints(dataPoints, response, isPowerMetric, isTemperatureMetric);
                    }
                    else
                    {
                        System.Diagnostics.Debug.WriteLine($"Series {i}: UNIDENTIFIED - skipping!");
                    }
                }
            }

            // קביעת ערכים נוכחיים
            response.CurrentPower = response.PowerData.Count > 0
                ? response.PowerData.Last().Value
                : (double?)null;

            response.CurrentTemperature = response.TemperatureData.Count > 0
                ? response.TemperatureData.Last().Value
                : (double?)null;

            response.Success = response.PowerData.Count > 0 || response.TemperatureData.Count > 0;
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"Error processing data series: {ex.Message}");
            response.Error = $"שגיאה בעיבוד נתוני המדדים: {ex.Message}";
        }
    }

    // פונקציית עזר לעיבוד נקודות נתונים
    private void ProcessDataPoints(JsonElement dataPoints, RackMetricsResponse response, 
        bool isPowerMetric, bool isTemperatureMetric)
    {
        foreach (var point in dataPoints.EnumerateArray())
        {
            if (point.TryGetProperty("xDataValue", out var xValue))
            {
                long timestamp = xValue.GetInt64();
                
                if (point.TryGetProperty("yDataValue", out var yValue) && 
                    !yValue.ValueKind.Equals(JsonValueKind.Null))
                {
                    double value = yValue.GetDouble();
                    
                    if (isPowerMetric)
                    {
                        // הכפלה ב-10 לערכי צריכת חשמל
                        response.PowerData.Add(new DataPoint
                        {
                            Timestamp = timestamp,
                            Value = value * 10
                        });
                    }
                    else if (isTemperatureMetric)
                    {
                        response.TemperatureData.Add(new DataPoint
                        {
                            Timestamp = timestamp,
                            Value = value
                        });
                    }
                }
            }
        }
    }

    [HttpPost]
    public async Task<IActionResult> UploadRoomImage(string roomId)
    {
        try
        {
            if (Request.Form.Files.Count == 0)
                return BadRequest(new { success = false, error = "לא נמצאה תמונה" });

            var file = Request.Form.Files[0];

            // בדיקת סוג קובץ
            var allowedTypes = new[] { "image/jpeg", "image/png", "image/webp", "image/gif" };
            if (!allowedTypes.Contains(file.ContentType.ToLower()))
                return BadRequest(new { success = false, error = "פורמט תמונה לא נתמך" });

            // הגבלת גודל - 2MB
            if (file.Length > 2 * 1024 * 1024)
                return BadRequest(new { success = false, error = "התמונה גדולה מדי (מקסימום 2MB)" });

            // קריאת התמונה
            using var ms = new MemoryStream();
            await file.CopyToAsync(ms);
            var base64 = Convert.ToBase64String(ms.ToArray());

            // שמירה
            var rooms = _roomLayouts.GetRooms();
            var room = rooms.FirstOrDefault(r => r.Id == roomId);
            if (room == null)
                return NotFound(new { success = false, error = "החדר לא נמצא" });

            // עדכון התמונה דרך ה-service
            var result = _roomLayouts.UpdateRoomImage(roomId, base64, file.ContentType);
            if (!result.Success)
                return BadRequest(new { success = false, error = result.Error });

            return Ok(new { success = true, imageBase64 = base64, mimeType = file.ContentType });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    [HttpDelete]
    public IActionResult RemoveRoomImage(string roomId)
    {
        try
        {
            var result = _roomLayouts.UpdateRoomImage(roomId, null, null);
            return Json(result);
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    // מתודה חדשה ליצירת נתונים מדומים
    private RackMetricsResponse GenerateMockRackMetrics(string rackId, string side, int minutes)
    {
        var response = new RackMetricsResponse
        {
            RackId = rackId,
            Success = true
        };

        // יצירת נקודות זמן מדומות
        var now = DateTimeOffset.UtcNow;
        var random = new Random();
        
        // יצירת נתוני צריכת חשמל מדומים
        for (int i = 0; i < minutes; i++)
        {
            var timestamp = now.AddMinutes(-minutes + i).ToUnixTimeSeconds();
            
            // צריכת חשמל בין 150kW 1150kW
            var powerValue = 150 + random.NextDouble() * 1000;
            
            response.PowerData.Add(new DataPoint
            {
                Timestamp = timestamp,
                Value = Math.Round(powerValue, 1)
            });
        }
        
        // יצירת נתוני טמפרטורה מדומים
        for (int i = 0; i < minutes; i++)
        {
            var timestamp = now.AddMinutes(-minutes + i).ToUnixTimeSeconds();
            
            // טמפרטורה בין 15°C ל-35°C
            var tempValue = 15 + random.NextDouble() * 20;
            
            response.TemperatureData.Add(new DataPoint
            {
                Timestamp = timestamp,
                Value = Math.Round(tempValue, 1)
            });
        }
        
        // קביעת ערכים נוכחיים
        if (response.PowerData.Count > 0)
        {
            response.CurrentPower = response.PowerData.Last().Value;
        }
        
        if (response.TemperatureData.Count > 0)
        {
            response.CurrentTemperature = response.TemperatureData.Last().Value;
        }
        
        return response;
    }

    private async Task<string> GetHelixRefreshToken()
    {
        try
        {
            using (var httpClient = new HttpClient())
            {
                var url = $"{_helixApiBaseUrl}/ims/api/v1/access_keys/login";
                
                var requestBody = new
                {
                    access_key = _helixAccessKey,
                    access_secret_key = _helixAccessSecretKey
                };

                var content = new StringContent(
                    JsonSerializer.Serialize(requestBody),
                    Encoding.UTF8,
                    "application/json"
                );

                var response = await httpClient.PostAsync(url, content);
                
                if (response.IsSuccessStatusCode)
                {
                    var responseContent = await response.Content.ReadAsStringAsync();
                    var tokenData = JsonSerializer.Deserialize<JsonElement>(responseContent);
                    
                    if (tokenData.TryGetProperty("token", out var token))
                    {
                        return token.GetString();
                    }
                }
                
                return null;
            }
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"Error getting refresh token: {ex}");
            return null;
        }
    }

    private async Task<string> GetHelixJwtToken(string refreshToken)
    {
        try
        {
            using (var httpClient = new HttpClient())
            {
                var url = $"{_helixApiBaseUrl}/ims/api/v1/auth/tokens";
                
                var requestBody = new
                {
                    token = refreshToken
                };

                var content = new StringContent(
                    JsonSerializer.Serialize(requestBody),
                    Encoding.UTF8,
                    "application/json"
                );

                var response = await httpClient.PostAsync(url, content);
                
                if (response.IsSuccessStatusCode)
                {
                    var responseContent = await response.Content.ReadAsStringAsync();
                    var tokenData = JsonSerializer.Deserialize<JsonElement>(responseContent);
                    
                    if (tokenData.TryGetProperty("json_web_token", out var jwtToken))
                    {
                        return jwtToken.GetString();
                    }
                }
                
                return null;
            }
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"Error getting JWT token: {ex}");
            return null;
        }
    }

    // מתודה נוספת לקבלת מטריקות נוכחיות בלבד (ללא היסטוריה)
    [HttpGet]
    public async Task<IActionResult> GetCurrentRackMetrics(string rackId, string side = "L")
    {
        try
        {
            if (string.IsNullOrEmpty(rackId))
            {
                return BadRequest(new { success = false, error = "מזהה ארון חסר" });
            }

            // וידוא שהצד תקין
            side = side.ToUpper();
            if (side != "L" && side != "R")
            {
                side = "L"; // ברירת מחדל
            }

            // קבלת מטריקות מ-Helix API (רק 5 דקות אחרונות)
            var metrics = await GetRackMetricsFromHelixAPI(rackId, side, 5);
            
            // החזרת רק הערכים הנוכחיים
            return Ok(new { 
                success = metrics.Success, 
                rackId = metrics.RackId,
                currentPower = metrics.CurrentPower,
                currentTemperature = metrics.CurrentTemperature,
                error = metrics.Success ? null : metrics.Error // רק אם יש שגיאה
            });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = $"שגיאה בקבלת מטריקות נוכחיות: {ex.Message}" });
        }
    }

    /// <summary>
    /// קבלת רשימת ציודים לגריטה לפי אתר
    /// </summary>
    [HttpGet]
    public IActionResult GetScrapItems(string dataCenterType)
    {
        try
        {
            if (string.IsNullOrEmpty(dataCenterType))
                return BadRequest(new { success = false, 
                    error = "חסר סוג חדר שרתים" });

            string scrapFilePath = GetScrapFilePath(dataCenterType);

            if (!System.IO.File.Exists(scrapFilePath))
                return Ok(new { success = true, items = new List<ScrapItem>() });

            string json = System.IO.File.ReadAllText(scrapFilePath);
            var items   = JsonSerializer.Deserialize<List<ScrapItem>>(json)
                        ?? new List<ScrapItem>();

            return Ok(new { success = true, items });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// הוספת ציוד לרשימת הגריטה (ללא מחיקה מהארון)
    /// </summary>
    [HttpPost]
    public IActionResult AddToScrap([FromBody] AddToScrapRequest request)
    {
        try
        {
            if (string.IsNullOrEmpty(request.Equipment) ||
                string.IsNullOrEmpty(request.DataCenterType))
            {
                return BadRequest(new { success = false, 
                    error = "חסרים פרמטרים נדרשים" });
            }

            string scrapFilePath = GetScrapFilePath(request.DataCenterType);

            // קריאת הרשימה הקיימת
            var items = new List<ScrapItem>();
            if (System.IO.File.Exists(scrapFilePath))
            {
                string existingJson = System.IO.File.ReadAllText(scrapFilePath);
                items = JsonSerializer.Deserialize<List<ScrapItem>>(existingJson)
                        ?? new List<ScrapItem>();
            }

            // הוספת הפריט החדש
            items.Add(new ScrapItem
            {
                Equipment      = request.Equipment,
                RackId         = request.RackId,
                StartPosition  = request.StartPosition,
                SizeUnits      = request.SizeUnits,
                Type           = request.Type ?? "other",
                DataCenterType = request.DataCenterType,
                RemovedAt      = DateTime.UtcNow.ToString("o"),
                RemovedBy      = request.RemovedBy ?? "Unknown",
                Notes          = request.Notes ?? ""
            });

            // שמירה אטומית
            WriteJsonAtomic(scrapFilePath, items);

            return Ok(new { success = true, 
                message = "הציוד נוסף לרשימת הגריטה" });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    [HttpPost]
    public IActionResult RemoveEquipmentToScrap(
        [FromBody] AddToScrapRequest request)
    {
        try
        {
            if (string.IsNullOrEmpty(request.Equipment)      ||
                string.IsNullOrEmpty(request.RackId)         ||
                string.IsNullOrEmpty(request.DataCenterType) ||
                request.StartPosition <= 0)
            {
                return BadRequest(new { success = false,
                    error = "חסרים פרמטרים נדרשים" });
            }

            // 1. הוסף לגריטה
            var addResult = AddToScrap(request) as OkObjectResult;
            if (addResult == null)
                return BadRequest(new { success = false,
                    error = "שגיאה בהוספה לגריטה" });

            // 2. מחק מהארון
            // ─── תיקון: אתרים דינמיים (layout:xxx) ───────────────
            bool isLayoutDC = request.DataCenterType
                .StartsWith("layout:", StringComparison.OrdinalIgnoreCase);

            if (isLayoutDC)
            {
                // ─── אתר דינמי: מחק ישירות מקובץ הקאש ───
                string cacheFilePath =
                    DataCenterCacheFilePath(request.DataCenterType);

                if (System.IO.File.Exists(cacheFilePath))
                {
                    try
                    {
                        string cacheJson =
                            System.IO.File.ReadAllText(cacheFilePath);

                        var racksDataDynamic =
                            JsonSerializer.Deserialize<
                                Dictionary<string, List<JsonElement>>>(
                                cacheJson,
                                new JsonSerializerOptions
                                {
                                    PropertyNameCaseInsensitive = true
                                });

                        if (racksDataDynamic != null &&
                            racksDataDynamic.TryGetValue(
                                request.RackId, out var rackListDynamic))
                        {
                            // מצא ומחק את הציוד
                            int removed = rackListDynamic.RemoveAll(elem =>
                            {
                                int    pos = 0;
                                string nm  = "";

                                if (elem.TryGetProperty(
                                    "startPosition", out var p1) ||
                                    elem.TryGetProperty(
                                    "StartPosition", out p1))
                                    p1.TryGetInt32(out pos);

                                if (elem.TryGetProperty(
                                    "equipment", out var e1) ||
                                    elem.TryGetProperty(
                                    "Equipment", out e1))
                                    nm = e1.GetString() ?? "";

                                return pos == request.StartPosition &&
                                    string.Equals(nm, request.Equipment,
                                        StringComparison.OrdinalIgnoreCase);
                            });

                            if (removed > 0)
                            {
                                // שמור חזרה לקאש
                                WriteJsonAtomic(cacheFilePath, racksDataDynamic);
                            }
                            // אם לא נמצא - לא שגיאה, ייתכן שכבר נמחק
                        }
                    }
                    catch (Exception ex)
                    {
                        System.Diagnostics.Debug.WriteLine(
                            $"[Scrap] Error removing from layout cache: " +
                            $"{ex.Message}");
                        // לא קריטי - הציוד נוסף לגריטה בכל מקרה
                    }
                }

                // ─── מחיקת קובץ חיבורים ───
                string connPath = Path.Combine(_connectionsFolderPath,
                    $"connections_{request.DataCenterType}_" +
                    $"{request.RackId}_{request.StartPosition}.json");

                if (System.IO.File.Exists(connPath))
                    System.IO.File.Delete(connPath);

                // ─── מחיקת קובץ הזנות חשמל ───
                string feedsPath = GetPowerFeedsFilePath(
                    request.DataCenterType,
                    request.RackId,
                    request.StartPosition);

                if (System.IO.File.Exists(feedsPath))
                    System.IO.File.Delete(feedsPath);

                return Ok(new { success = true,
                    message = "הציוד הועבר לגריטה בהצלחה" });
            }

            // ─── אתר קלאסי (PT / RG): הקוד המקורי ───────────────
            var racksData = LoadRacksDataFromExcel(request.DataCenterType);

            if (!racksData.TryGetValue(request.RackId, out var rackData))
                return NotFound(new { success = false,
                    error = $"ארון {request.RackId} לא נמצא" });

            int indexToRemove = -1;
            for (int i = 0; i < rackData.Count; i++)
            {
                int    pos = GetIntProperty(rackData[i], "startPosition");
                string nm  = GetStringProperty(rackData[i], "equipment");

                if (pos == request.StartPosition &&
                    string.Equals(nm, request.Equipment,
                        StringComparison.OrdinalIgnoreCase))
                {
                    indexToRemove = i;
                    break;
                }
            }

            if (indexToRemove < 0)
                return NotFound(new { success = false,
                    error = "הציוד לא נמצא בארון" });

            rackData.RemoveAt(indexToRemove);
            SaveRacksData(request.DataCenterType, racksData);

            // 3. מחיקת קובץ חיבורים
            string connFilePath = Path.Combine(_connectionsFolderPath,
                $"connections_{request.DataCenterType}_" +
                $"{request.RackId}_{request.StartPosition}.json");

            if (System.IO.File.Exists(connFilePath))
                System.IO.File.Delete(connFilePath);

            // 4. מחיקת קובץ הזנות חשמל
            string feedsFilePath = GetPowerFeedsFilePath(
                request.DataCenterType,
                request.RackId,
                request.StartPosition);

            if (System.IO.File.Exists(feedsFilePath))
                System.IO.File.Delete(feedsFilePath);

            return Ok(new { success = true,
                message = "הציוד הועבר לגריטה בהצלחה" });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// הסרת ציוד מרשימת הגריטה (לאחר שנשלח לגריטה בפועל)
    /// </summary>
    [HttpDelete]
    public IActionResult RemoveFromScrap(
        [FromBody] RemoveFromScrapRequest request)
    {
        try
        {
            if (string.IsNullOrEmpty(request.DataCenterType))
                return BadRequest(new { success = false, 
                    error = "חסר סוג חדר שרתים" });

            string scrapFilePath = GetScrapFilePath(request.DataCenterType);

            if (!System.IO.File.Exists(scrapFilePath))
                return Ok(new { success = true, 
                    message = "הפריט לא נמצא ברשימה" });

            string json  = System.IO.File.ReadAllText(scrapFilePath);
            var items    = JsonSerializer.Deserialize<List<ScrapItem>>(json)
                        ?? new List<ScrapItem>();

            // מחיקה לפי שילוב ייחודי
            int removed = items.RemoveAll(i =>
                string.Equals(i.Equipment, request.Equipment,
                    StringComparison.OrdinalIgnoreCase) &&
                string.Equals(i.RackId, request.RackId,
                    StringComparison.OrdinalIgnoreCase) &&
                i.StartPosition == request.StartPosition &&
                i.RemovedAt     == request.RemovedAt);

            if (removed == 0)
                return NotFound(new { success = false, 
                    error = "הפריט לא נמצא ברשימת הגריטה" });

            WriteJsonAtomic(scrapFilePath, items);

            return Ok(new { success = true, 
                message = "הפריט הוסר מרשימת הגריטה" });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// קבלת מטריקות נוכחיות עם קאש בקובץ
    /// אם הקאש עדכני (פחות מ-5 דקות) - מחזיר מהקאש
    /// אחרת - מביא מה-API ומעדכן את הקאש
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> GetCurrentRackMetricsCached(
        string rackId, 
        string dataCenterType,
        string side = "L")
    {
        try
        {
            if (string.IsNullOrEmpty(rackId))
                return BadRequest(new { success = false, error = "מזהה ארון חסר" });

            side = side.ToUpper();
            if (side != "L" && side != "R") side = "L";

            string cacheFilePath = Path.Combine(
                _metricsCacheFolderPath,
                $"metrics_{dataCenterType}_{rackId}_{side}.json");

            // *** נסה לטעון מקאש קובץ ***
            if (System.IO.File.Exists(cacheFilePath))
            {
                try
                {
                    string cachedJson = System.IO.File.ReadAllText(cacheFilePath);
                    var cached = JsonSerializer.Deserialize<MetricsCacheEntry>(cachedJson);

                    if (cached != null)
                    {
                        var cacheAge = DateTime.UtcNow - cached.CachedAt;

                        // קאש תקף אם פחות מ-6 דקות (רענון כל 5 דקות)
                        if (cacheAge.TotalMinutes < 6)
                        {
                            System.Diagnostics.Debug.WriteLine(
                                $"[MetricsCache] HIT: {rackId}-{side} " +
                                $"(age: {cacheAge.TotalSeconds:F0}s)");

                            return Ok(new
                            {
                                success        = cached.Success,
                                rackId         = cached.RackId,
                                currentPower   = cached.CurrentPower,
                                currentTemperature = cached.CurrentTemperature,
                                fromCache      = true,
                                cachedAt       = cached.CachedAt,
                                error          = cached.Success ? null : cached.Error
                            });
                        }

                        System.Diagnostics.Debug.WriteLine(
                            $"[MetricsCache] STALE: {rackId}-{side} " +
                            $"(age: {cacheAge.TotalMinutes:F1}m) - refreshing");
                    }
                }
                catch (Exception ex)
                {
                    System.Diagnostics.Debug.WriteLine(
                        $"[MetricsCache] Error reading cache for {rackId}-{side}: {ex.Message}");
                    // המשך לטעינה מה-API
                }
            }

            // *** קאש לא קיים / פג תוקף - טען מה-API ***
            System.Diagnostics.Debug.WriteLine(
                $"[MetricsCache] MISS: {rackId}-{side} - fetching from API");

            var metrics = await GetRackMetricsFromHelixAPI(rackId, side, 5);

            // *** שמור לקאש קובץ ***
            try
            {
                var entry = new MetricsCacheEntry
                {
                    RackId             = rackId,
                    Side               = side,
                    DataCenterType     = dataCenterType,
                    Success            = metrics.Success,
                    CurrentPower       = metrics.CurrentPower,
                    CurrentTemperature = metrics.CurrentTemperature,
                    Error              = metrics.Error,
                    CachedAt           = DateTime.UtcNow
                };

                string entryJson = JsonSerializer.Serialize(entry,
                    new JsonSerializerOptions { WriteIndented = false });

                string tmpPath = cacheFilePath + ".tmp";
                System.IO.File.WriteAllText(tmpPath, entryJson);
                System.IO.File.Move(tmpPath, cacheFilePath, overwrite: true);

                System.Diagnostics.Debug.WriteLine(
                    $"[MetricsCache] SAVED: {rackId}-{side} " +
                    $"(power={metrics.CurrentPower}, temp={metrics.CurrentTemperature})");
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine(
                    $"[MetricsCache] Error saving cache for {rackId}-{side}: {ex.Message}");
                // לא קריטי - ממשיכים
            }

            return Ok(new
            {
                success            = metrics.Success,
                rackId             = metrics.RackId,
                currentPower       = metrics.CurrentPower,
                currentTemperature = metrics.CurrentTemperature,
                fromCache          = false,
                cachedAt           = DateTime.UtcNow,
                error              = metrics.Success ? null : metrics.Error
            });
        }
        catch (Exception ex)
        {
            return BadRequest(new
            {
                success = false,
                error   = $"שגיאה בקבלת מטריקות: {ex.Message}"
            });
        }
    }

    /// <summary>
    /// עדכון קאש מטריקות לכל הארונות ברקע
    /// נקרא מה-dashboard לפני טעינת הנתונים
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> UpdateMetricsCache()
    {
        try
        {
            var allRacks = GetAllRacksForCache();
            int updated  = 0;
            int skipped  = 0;
            int failed   = 0;

            // עדכון מקבילי - עד 5 ארונות בו-זמנית
            var semaphore = new System.Threading.SemaphoreSlim(5, 5);
            var tasks     = new List<Task>();

            foreach (var rack in allRacks)
            {
                foreach (var side in new[] { "L", "R" })
                {
                    var rackId         = rack.RackId;
                    var dataCenterType = rack.DataCenterType;
                    var sideLocal      = side;

                    tasks.Add(Task.Run(async () =>
                    {
                        await semaphore.WaitAsync();
                        try
                        {
                            string cacheFilePath = Path.Combine(
                                _metricsCacheFolderPath,
                                $"metrics_{dataCenterType}_{rackId}_{sideLocal}.json");

                            // בדוק אם הקאש עדיין תקף
                            if (System.IO.File.Exists(cacheFilePath))
                            {
                                try
                                {
                                    string existingJson =
                                        System.IO.File.ReadAllText(cacheFilePath);
                                    var existing =
                                        JsonSerializer.Deserialize<MetricsCacheEntry>(
                                            existingJson);

                                    if (existing != null)
                                    {
                                        var age = DateTime.UtcNow - existing.CachedAt;
                                        if (age.TotalMinutes < 4)
                                        {
                                            System.Threading.Interlocked.Increment(
                                                ref skipped);
                                            return; // קאש עדיין טרי
                                        }
                                    }
                                }
                                catch { /* המשך לעדכון */ }
                            }

                            // טען מה-API ושמור
                            var metrics = await GetRackMetricsFromHelixAPI(
                                rackId, sideLocal, 5);

                            var entry = new MetricsCacheEntry
                            {
                                RackId             = rackId,
                                Side               = sideLocal,
                                DataCenterType     = dataCenterType,
                                Success            = metrics.Success,
                                CurrentPower       = metrics.CurrentPower,
                                CurrentTemperature = metrics.CurrentTemperature,
                                Error              = metrics.Error,
                                CachedAt           = DateTime.UtcNow
                            };

                            string entryJson = JsonSerializer.Serialize(entry);
                            string tmpPath   = cacheFilePath + ".tmp";
                            System.IO.File.WriteAllText(tmpPath, entryJson);
                            System.IO.File.Move(tmpPath, cacheFilePath,
                                overwrite: true);

                            System.Threading.Interlocked.Increment(ref updated);
                        }
                        catch (Exception ex)
                        {
                            System.Diagnostics.Debug.WriteLine(
                                $"[MetricsCache] Failed {rackId}-{sideLocal}: " +
                                $"{ex.Message}");
                            System.Threading.Interlocked.Increment(ref failed);
                        }
                        finally
                        {
                            semaphore.Release();
                        }
                    }));
                }
            }

            await Task.WhenAll(tasks);

            System.Diagnostics.Debug.WriteLine(
                $"[MetricsCache] UpdateAll: updated={updated}, " +
                $"skipped={skipped}, failed={failed}");

            return Ok(new
            {
                success = true,
                updated,
                skipped,
                failed,
                totalRacks = allRacks.Count
            });
        }
        catch (Exception ex)
        {
            return BadRequest(new { success = false, error = ex.Message });
        }
    }

    // *** פונקציית עזר: קבלת כל הארונות לצורך עדכון קאש ***
    private List<(string RackId, string DataCenterType)> GetAllRacksForCache()
    {
        var result = new List<(string RackId, string DataCenterType)>();

        foreach (var dcType in new[] { "RG", "PT" })
        {
            try
            {
                var racksData = LoadRacksDataFromExcel(dcType);
                foreach (var rackId in racksData.Keys)
                {
                    result.Add((rackId, dcType));
                }
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine(
                    $"[MetricsCache] Error loading racks for {dcType}: {ex.Message}");
            }
        }

        return result;
    }

    // ─── טען הרשאות ───
    private DataCenterPermissions LoadPermissions()
    {
        lock (_permLock)
        {
            if (!System.IO.File.Exists(_permissionsPath))
                return GetDefaultPermissions();
            try
            {
                var json = System.IO.File.ReadAllText(_permissionsPath, Encoding.UTF8);
                return JsonSerializer.Deserialize<DataCenterPermissions>(
                    json,
                    new JsonSerializerOptions { PropertyNameCaseInsensitive = true }
                ) ?? GetDefaultPermissions();
            }
            catch
            {
                return GetDefaultPermissions();
            }
        }
    }

    // ─── ברירת מחדל ───
    private DataCenterPermissions GetDefaultPermissions() => new()
    {
        Editors     = new List<string> { "shabtayr" },
        Viewers     = new List<string>(),
        LastUpdated = DateTime.Now.ToString("yyyy-MM-dd HH:mm"),
        UpdatedBy   = "system"
    };

    // ─── שמור הרשאות ───
    private void SavePermissionsPrivate(DataCenterPermissions perms)
    {
        lock (_permLock)
        {
            var dir = Path.GetDirectoryName(_permissionsPath);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                Directory.CreateDirectory(dir);

            var json = JsonSerializer.Serialize(perms,
                new JsonSerializerOptions { WriteIndented = true });
            System.IO.File.WriteAllText(_permissionsPath, json, Encoding.UTF8);
        }
    }

    // ─── GET: קבל הרשאות ────────────────────────────────────────
    [HttpGet]
    public IActionResult GetPermissions()
    {
        try
        {
            // רק Admin ו-NOC יכולים לראות הרשאות
            var username = GetCurrentUsername();
            if (!IsAdminOrNoc(username))
                return Json(new { success = false, error = "אין הרשאה" });

            var perms = LoadPermissions();
            return Json(new { success = true, permissions = perms });
        }
        catch (Exception ex)
        {
            return Json(new { success = false, error = ex.Message });
        }
    }

    // ─── POST: שמור הרשאות ──────────────────────────────────────
    [HttpPost]
    public IActionResult SavePermissions([FromBody] DataCenterPermissions request)
    {
        try
        {
            var username = GetCurrentUsername();
            if (!IsAdminOrNoc(username))
                return Json(new { success = false, error = "אין הרשאה" });

            if (request == null)
                return Json(new { success = false, error = "בקשה לא תקינה" });

            request.Editors     = request.Editors.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            request.Viewers     = request.Viewers.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            request.LastUpdated = DateTime.Now.ToString("yyyy-MM-dd HH:mm");
            request.UpdatedBy   = username;

            SavePermissionsPrivate(request);

            return Json(new { success = true, message = "הרשאות נשמרו בהצלחה" });
        }
        catch (Exception ex)
        {
            return Json(new { success = false, error = ex.Message });
        }
    }

    private bool IsCurrentUserAdmin()
    {
        // ── אפשרות 1: לפי Role ──────────────────────────────────
        if (User?.IsInRole("Admin") == true)  return true;
        if (User?.IsInRole("admin") == true)  return true;

        // ── אפשרות 2: לפי Claim ─────────────────────────────────
        var roleClaim = User?.FindFirst("role")?.Value
                    ?? User?.FindFirst(
                            System.Security.Claims.ClaimTypes.Role
                        )?.Value ?? "";

        if (roleClaim.Equals("admin",
                StringComparison.OrdinalIgnoreCase)) return true;

        // ── אפשרות 3: קרא מקובץ הרשאות דינמי ───────────────────
        var username = GetCurrentUsername();
        var perms = LoadServersPermissions();

        if (perms.Admins.Contains(username,
                StringComparer.OrdinalIgnoreCase))
            return true;

        // ── fallback: רשימה קשיחה ────────────────────────────────
        var hardcodedAdmins = new HashSet<string>(
            StringComparer.OrdinalIgnoreCase)
        {
            "talyoh",
            "admin",
            "administrator"
        };
        return hardcodedAdmins.Contains(username);
    }


    // ─── טען הרשאות שרתים ────────────────────────────────────────
    private ServersPermissions LoadServersPermissions()
    {
        lock (_permLock)
        {
            if (!System.IO.File.Exists(_permissionsPath))
                return GetDefaultServersPermissions();

            try
            {
                var json = System.IO.File.ReadAllText(
                    _permissionsPath, Encoding.UTF8);
                return JsonSerializer.Deserialize<ServersPermissions>(
                    json,
                    new JsonSerializerOptions
                    {
                        PropertyNameCaseInsensitive = true
                    }
                ) ?? GetDefaultServersPermissions();
            }
            catch
            {
                return GetDefaultServersPermissions();
            }
        }
    }

    // ─── ברירת מחדל ──────────────────────────────────────────────
    private ServersPermissions GetDefaultServersPermissions()
    {
        return new ServersPermissions
        {
            Admins      = new List<string> { "talyoh" },
            Editors     = new List<string>(),              
            LastUpdated = DateTime.Now.ToString("yyyy-MM-dd HH:mm"),
            UpdatedBy   = "system"
        };
    }

    // ─── GET: קבל הרשאות שרתים ───────────────────────────────────
    [HttpGet]
    public IActionResult GetServersPermissions()
    {
        try
        {
            if (!IsCurrentUserAdmin())
                return Json(new { success = false, error = "אין הרשאה" });

            var perms = LoadServersPermissions();
            return Json(new { success = true, permissions = perms });
        }
        catch (Exception ex)
        {
            return Json(new { success = false, error = ex.Message });
        }
    }
    
    // ─── GET: קבל רשימת משתמשים ─────────────────────────────────
    [HttpGet]
    public IActionResult GetAllUsers()
    {
        try
        {
            if (!IsCurrentUserAdmin())
                return Json(new { success = false, error = "אין הרשאה" });

            // ─── קרא משתמשים מ-UserService (זהה לקטלוג) ────────
            var users = _userService.GetAllUsers();

            return Json(new
            {
                success = true,
                users   = users
                    .Select(u => new
                    {
                        username    = u.Username,
                        displayName = u.DisplayName ?? u.Username,
                        role        = u.Role.ToString()
                    })
                    .OrderBy(u => u.displayName)
                    .ToList()
            });
        }
        catch (Exception ex)
        {
            return Json(new { success = false, error = ex.Message });
        }
    }

    // ─── GET: בדוק הרשאות משתמש נוכחי ──────────────────────────
    [HttpGet]
    public IActionResult GetMyPermissions()
    {
        try
        {
            var username = GetCurrentUsername();
            var role     = GetCurrentUserRole();
            var perms    = LoadPermissions();

            bool canEdit = role == "Admin" || role == "NOC" ||
                        perms.Editors.Contains(username,
                            StringComparer.OrdinalIgnoreCase);

            bool isAdminOrNoc = IsAdminOrNoc(username);

            return Json(new
            {
                success      = true,
                username,
                role,
                canEdit,
                isAdminOrNoc,
                permissions  = perms
            });
        }
        catch (Exception ex)
        {
            return Json(new { success = false, error = ex.Message });
        }
    }
    
    [HttpDelete]
    public IActionResult DeleteRoom([FromBody] DeleteRoomRequest request)
    {
        if (request == null || string.IsNullOrEmpty(request.Id))
            return Json(new { success = false, error = "מזהה חדר חסר" });

        var result = _roomLayouts.DeleteRoom(request.Id);
        return Json(result);
    }

    // ─── עזרים פרטיים ───────────────────────────────────────────
    private string GetCurrentUsername()
    {
        return User?.Identity?.Name
            ?? User?.FindFirst("username")?.Value
            ?? "Unknown";
    }

    private string GetCurrentUserRole()
    {
        return User?.FindFirst("role")?.Value
            ?? User?.FindFirst(
                System.Security.Claims.ClaimTypes.Role
            )?.Value ?? "";
    }

    private bool IsAdminOrNoc(string username)
    {
        var role = GetCurrentUserRole();
        return role == "Admin" || role == "NOC";
    }

    // ===== פונקציות עזר פרטיות =====

    private string GetScrapFilePath(string dataCenterType)
    {
        // ─── נקה תווים לא חוקיים משם הקובץ ───
        var invalid = Path.GetInvalidFileNameChars();
        var safe = new string((dataCenterType ?? "unknown")
            .Select(ch => invalid.Contains(ch) ? '_' : ch)
            .ToArray());

        if (string.IsNullOrWhiteSpace(safe))
            safe = "unknown";

        return Path.Combine(_scrapFolderPath, $"scrap_{safe}.json");
    }

    private void WriteJsonAtomic<T>(string filePath, T data)
    {
        string json = JsonSerializer.Serialize(data,
            new JsonSerializerOptions { WriteIndented = true });
        string tmp  = filePath + ".tmp";
        System.IO.File.WriteAllText(tmp, json);
        System.IO.File.Move(tmp, filePath, overwrite: true);
    }

    [HttpGet]
    public IActionResult GetRoomLayouts()
    {
        try
        {
            return Json(new { success = true, rooms = _roomLayouts.GetRooms() });
        }
        catch (Exception ex)
        {
            return Json(new { success = false, error = ex.Message });
        }
    }

    [HttpPost]
    public IActionResult CreateRoom([FromBody] CreateRoomRequest request)
    {
        if (request == null)
            return Json(new { success = false, error = "בקשה לא תקינה" });

        var result = _roomLayouts.CreateRoom(request);
        return Json(result);
    }

    [HttpPut]
    public IActionResult UpdateRoomLayout([FromBody] UpdateRoomRequest request)
    {
        if (request == null)
            return Json(new { success = false, error = "בקשה לא תקינה" });

        var result = _roomLayouts.UpdateRoom(request);
        if (result.RequiresConfirmation && !string.IsNullOrEmpty(request.Id))
        {
            int equipmentAtRisk = CountEquipmentOnRacksRemovedByUpdate(request);
            if (equipmentAtRisk > 0)
            {
                result.Warning = (result.Warning ?? "") +
                    $" השינוי ישפיע על {equipmentAtRisk} פריטי ציוד המותקנים בארונות שיוסרו.";
            }
        }
        return Json(result);
    }

    private int CountEquipmentOnRacksRemovedByUpdate(UpdateRoomRequest request)
    {
        try
        {
            var room = _roomLayouts.GetRooms()
                .FirstOrDefault(r => r.Id == request.Id);
            if (room == null) return 0;

            var racksData = LoadRacksDataFromExcel("layout:" + room.Id);
            var orderedRows = room.Rows.OrderBy(r => r.Index).ToList();
            var removedIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (var row in orderedRows.Skip(request.RowCount))
            {
                foreach (var rack in row.Racks)
                    removedIds.Add(rack.Id);
            }

            foreach (var row in orderedRows.Take(request.RowCount))
            {
                int target = request.RacksPerRow;
                if (request.RowRacksOverride != null &&
                    request.RowRacksOverride.TryGetValue(row.Id, out int overrideCount) &&
                    overrideCount > 0)
                {
                    target = overrideCount;
                }

                var orderedRacks = row.Racks.OrderBy(r => r.PositionIndex).ToList();
                foreach (var rack in orderedRacks.Skip(target))
                    removedIds.Add(rack.Id);
            }

            int count = 0;
            foreach (var rackId in removedIds)
            {
                if (racksData.TryGetValue(rackId, out var items) && items != null)
                    count += items.Count;
            }
            return count;
        }
        catch
        {
            return 0;
        }
    }

    [HttpPut]
    public IActionResult UpdateRowRacksPerRow(
        [FromBody] UpdateRowRacksRequest request)
    {
        if (request == null)
            return Json(new { success = false, error = "בקשה לא תקינה" });
        
        var result = _roomLayouts.UpdateRowRacksPerRow(request);
        return Json(result);
    }

    [HttpPost]
    public IActionResult AddRackToRow([FromBody] AddRackRequest request)
    {
        if (request == null)
            return Json(new { success = false, error = "בקשה לא תקינה" });

        var result = _roomLayouts.AddRackToRow(request);
        return Json(result);
    }

    [HttpPut]
    public IActionResult UpdateRackUSize([FromBody] UpdateRackUSizeRequest request)
    {
        if (request == null)
            return Json(new { success = false, error = "בקשה לא תקינה" });

        var result = _roomLayouts.UpdateRackUSize(request);
        return Json(result);
    }

    /// <summary>
    /// ספירת סה"כ רשומות תיעוד (חיבורים או הזנות חשמל) לאתר
    /// משמש ל"סיכום מיפויים" בממשק המפה
    /// </summary>
    /// <param name="dataCenterType">PT או RG</param>
    /// <param name="type">connections | powerfeeds</param>
    [HttpGet]
    public IActionResult GetAllDocumentationCounts(
        string dataCenterType, string type)
    {
        try
        {
            if (string.IsNullOrEmpty(dataCenterType) ||
                string.IsNullOrEmpty(type))
            {
                return BadRequest(new
                {
                    success    = false,
                    error      = "חסרים פרמטרים נדרשים",
                    totalItems = 0
                });
            }

            if (!Directory.Exists(_connectionsFolderPath))
            {
                return Ok(new
                {
                    success    = true,
                    totalItems = 0
                });
            }

            int totalItems = 0;

            if (type == "connections")
            {
                // ── ספירת רשומות חיבורים ──
                // פורמט קובץ: connections_{dataCenterType}_{rackId}_{position}.json
                string pattern =
                    $"connections_{dataCenterType}_*.json";

                foreach (var file in Directory.GetFiles(
                    _connectionsFolderPath, pattern))
                {
                    try
                    {
                        string json = System.IO.File.ReadAllText(file);

                        if (string.IsNullOrWhiteSpace(json))
                            continue;

                        var connections = ReadConnectionsFlexible(json);

                        // ספור רק חיבורים שיש להם לפחות port מוגדר
                        int validCount = connections.Count(c =>
                            !string.IsNullOrWhiteSpace(c.Port));

                        totalItems += validCount;
                    }
                    catch (Exception ex)
                    {
                        System.Diagnostics.Debug.WriteLine(
                            $"[DocCounts] Error reading connections file " +
                            $"{Path.GetFileName(file)}: {ex.Message}");
                        // דלג על קבצים פגומים
                    }
                }
            }
            else if (type == "powerfeeds")
            {
                // ── ספירת רשומות הזנות חשמל ──
                // פורמט קובץ: powerfeeds_{dataCenterType}_{rackId}_{position}.json
                string pattern =
                    $"powerfeeds_{dataCenterType}_*.json";

                foreach (var file in Directory.GetFiles(
                    _connectionsFolderPath, pattern))
                {
                    try
                    {
                        string json = System.IO.File.ReadAllText(file);

                        if (string.IsNullOrWhiteSpace(json))
                            continue;

                        var feeds = JsonSerializer
                            .Deserialize<List<PowerFeed>>(json,
                                new JsonSerializerOptions
                                {
                                    PropertyNameCaseInsensitive = true
                                })
                            ?? new List<PowerFeed>();

                        // ספור רק הזנות שיש להם לפחות socketType מוגדר
                        int validCount = feeds.Count(f =>
                            !string.IsNullOrWhiteSpace(f.SocketType) ||
                            !string.IsNullOrWhiteSpace(f.Current)    ||
                            !string.IsNullOrWhiteSpace(f.Consumption));

                        totalItems += validCount;
                    }
                    catch (Exception ex)
                    {
                        System.Diagnostics.Debug.WriteLine(
                            $"[DocCounts] Error reading powerfeeds file " +
                            $"{Path.GetFileName(file)}: {ex.Message}");
                        // דלג על קבצים פגומים
                    }
                }
            }
            else
            {
                return BadRequest(new
                {
                    success    = false,
                    error      = $"סוג לא נתמך: {type}",
                    totalItems = 0
                });
            }

            System.Diagnostics.Debug.WriteLine(
                $"[DocCounts] dataCenterType={dataCenterType}, " +
                $"type={type}, totalItems={totalItems}");

            return Ok(new
            {
                success    = true,
                totalItems,
                dataCenterType,
                type
            });
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine(
                $"[DocCounts] Error: {ex.Message}");

            // החזרת 0 במקום שגיאה - לא קריטי לממשק
            return Ok(new
            {
                success    = false,
                totalItems = 0,
                error      = ex.Message
            });
        }
    }

    public class RackMetricsRequest
    {
        public string RackId { get; set; }
        public string Side { get; set; } = "L";
        public int Minutes { get; set; } = 60;
    }

    public class DataPoint
    {
        public long Timestamp { get; set; }
        public double Value { get; set; }
    }

    public class RackMetricsResponse
    {
        public bool Success { get; set; }
        public string RackId { get; set; }
        public List<DataPoint> PowerData { get; set; } = new List<DataPoint>();
        public List<DataPoint> TemperatureData { get; set; } = new List<DataPoint>();
        public double? CurrentPower { get; set; }
        public double? CurrentTemperature { get; set; }
        public string Error { get; set; }
    }

    public class EquipmentRequest
    {
        public string RackId { get; set; }
        public string DataCenterType { get; set; }
        public int StartPosition { get; set; }
        public int SizeUnits { get; set; }
        public string Equipment { get; set; }
    }

    public class EditEquipmentRequest : EquipmentRequest
    {
        public int OriginalStartPosition { get; set; }
        public string OriginalEquipment { get; set; }
        public string NewRackId { get; set; }  
        public int NewStartPosition { get; set; }
        public int NewSizeUnits { get; set; }
        public string NewEquipment { get; set; }
        public string NewDataCenterType { get; set; }
    }

    public class CopyEquipmentRequest
    {
        public string SourceRackId          { get; set; }
        public string SourceDataCenterType  { get; set; }
        public int    SourceStartPosition   { get; set; }
        public string SourceEquipment       { get; set; }
        public string TargetRackId          { get; set; }
        public string TargetDataCenterType  { get; set; }
        public int    TargetStartPosition   { get; set; }
        public int    TargetSizeUnits       { get; set; }
        public string TargetEquipment       { get; set; } // אופציונלי - שם חדש
    }

    public class CopyRackRequest
    {
        public string SourceRackId          { get; set; }
        public string SourceDataCenterType  { get; set; }
        public string TargetRackId          { get; set; }
        public string TargetDataCenterType  { get; set; }
        public bool   OverwriteTarget       { get; set; } = false;
    }

    public class RemoveEquipmentRequest
    {
        public string RackId { get; set; }
        public string DataCenterType { get; set; }
        public int StartPosition { get; set; }
        public string Equipment { get; set; }
    }
    
    // מחלקה לקבלת הנתונים מהבקשה
    public class EquipmentConnectionsRequest
    {
        public string          EquipmentId  { get; set; }
        public string          RackId       { get; set; }
        public string          DataCenterType { get; set; }
        public int             StartPosition { get; set; }
        public List<Connection> Connections { get; set; }
        public List<PowerFeed>  PowerFeeds  { get; set; } // ← חדש
    }

    // מחלקה לייצוג חיבור
    public class Connection
    {
        public string Port        { get; set; }
        public string Type { get; set; }
        public string ConnectedTo { get; set; }
        public string Description { get; set; }
        public string Speed { get; set; }
    }

    // מחלקה לייצוג חיבור ציוד
    public class EquipmentConnection
    {
        public string Port        { get; set; }
        public string Type { get; set; }
        public string ConnectedTo { get; set; }
        public string Description { get; set; }
        public string Speed { get; set; }
    }

    public class EquipmentItem
    {
        public int StartPosition { get; set; }
        public int SizeUnits { get; set; }
        public string Equipment { get; set; }
        public string Type { get; set; }
    }

    public class ScrapItem
    {
        public string Equipment    { get; set; }
        public string RackId       { get; set; }
        public int    StartPosition { get; set; }
        public int    SizeUnits    { get; set; }
        public string Type         { get; set; }
        public string DataCenterType { get; set; }
        public string RemovedAt    { get; set; }  // ISO timestamp
        public string RemovedBy    { get; set; }  // שם משתמש
        public string Notes        { get; set; }  // הערות אופציונליות
    }

    public class AddToScrapRequest
    {
        public string Equipment      { get; set; }
        public string RackId         { get; set; }
        public int    StartPosition  { get; set; }
        public int    SizeUnits      { get; set; }
        public string Type           { get; set; }
        public string DataCenterType { get; set; }
        public string RemovedBy      { get; set; }
        public string Notes          { get; set; }
    }

    public class RemoveFromScrapRequest
    {
        public string DataCenterType { get; set; }
        public string Equipment      { get; set; }
        public string RackId         { get; set; }
        public int    StartPosition  { get; set; }
        public string RemovedAt      { get; set; }
    }
    
    // *** מחלקה לשמירת קאש מטריקות ***
    public class MetricsCacheEntry
    {
        public string   RackId             { get; set; }
        public string   Side               { get; set; }
        public string   DataCenterType     { get; set; }
        public bool     Success            { get; set; }
        public double?  CurrentPower       { get; set; }
        public double?  CurrentTemperature { get; set; }
        public string   Error              { get; set; }
        public DateTime CachedAt           { get; set; }
    }

    // ─── מודל הרשאות ───
    public class DataCenterPermissions
    {
        public List<string> Editors      { get; set; } = new(); // יכולים לערוך ציוד
        public List<string> Viewers      { get; set; } = new(); // צפייה בלבד
        public string       LastUpdated  { get; set; } = "";
        public string?      UpdatedBy    { get; set; }
    }

    public class PowerFeed
    {
        public string SocketType  { get; set; } = "";  // C13, C19, C15, Schuko, Other
        public string Voltage     { get; set; } = "";  // 230V, 120V, 400V
        public string Current     { get; set; } = "";  // טקסט חופשי: "10A"
        public string Consumption { get; set; } = "";  // טקסט חופשי: "500W"
        public string Pdu         { get; set; } = "";  // R, L, R+L
        public string Notes       { get; set; } = "";  // הערות חופשיות
    }

    public class ServersPermissions
    {
        public List<string> Admins      { get; set; } = new();
        public List<string> Editors     { get; set; } = new();
        public string       LastUpdated { get; set; } = "";
        public string?      UpdatedBy   { get; set; }
    }

    // מחלקה פנימית לקריאה מקבצים ישנים וחדשים
    private class ConnectionRaw
    {
        public JsonElement Port        { get; set; } // גמיש - int או string
        public string     Type        { get; set; }
        public string     ConnectedTo { get; set; }
        public string     Description { get; set; }
        public string     Speed       { get; set; }
    }

    // ── מחלקות סטטוס השלמה ──
    public class CompletionStatus
    {
        public bool    ConnectionsCompleted   { get; set; } = false;
        public string? ConnectionsCompletedAt { get; set; }
        public string? ConnectionsCompletedBy { get; set; }
        public bool    PowerFeedsCompleted    { get; set; } = false;
        public string? PowerFeedsCompletedAt  { get; set; }
        public string? PowerFeedsCompletedBy  { get; set; }
    }

    public class CompletionStatusRequest
    {
        public string RackId         { get; set; }
        public string DataCenterType { get; set; }
        public int    StartPosition  { get; set; }
        public string TableType      { get; set; } // "connections" | "powerfeeds"
        public bool   IsCompleted    { get; set; }
    }

    public class RackCompletionSummary
    {
        public string RackId                  { get; set; }
        public int    StartPosition           { get; set; }
        public bool   HasConnectionsCompleted { get; set; } = false;
        public bool   HasPowerFeedsCompleted  { get; set; } = false;
    }

    public class DeleteRoomRequest
    {
        public string? Id { get; set; }
    }
    
    // ── מחלקת הבקשה ──
    public class SwapRacksRequest
    {
        public string RackAId          { get; set; }
        public string DataCenterTypeA  { get; set; }
        public string RackBId          { get; set; }
        public string DataCenterTypeB  { get; set; }
    }
}

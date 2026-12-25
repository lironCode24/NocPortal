using System.Text.Json;

namespace NocPortal.Services;

public class PublicDashboardService
{
    private readonly string _filePath;
    private readonly object _lock = new();

    private static readonly string[] Defaults =
    {
        "systems-catalog",
        "activities",
        "changes",
        "servers"
    };

    public PublicDashboardService(IWebHostEnvironment env)
    {
        var directory = PortalPaths.FilesRoot;

        Directory.CreateDirectory(directory);

        _filePath = Path.Combine(
            directory,
            "public-dashboards.json"
        );
    }

    public List<string> GetPublicDashboards()
    {
        lock (_lock)
        {
            if (!File.Exists(_filePath))
                return Defaults.ToList();

            var json = File.ReadAllText(_filePath);

            return JsonSerializer.Deserialize<List<string>>(json)
                   ?? new List<string>();
        }
    }

    public bool IsPublic(string dashboardId)
    {
        return GetPublicDashboards().Contains(
            dashboardId,
            StringComparer.OrdinalIgnoreCase
        );
    }

    public void Save(List<string> dashboardIds)
    {
        lock (_lock)
        {
            var json = JsonSerializer.Serialize(
                dashboardIds.Distinct(StringComparer.OrdinalIgnoreCase),
                new JsonSerializerOptions
                {
                    WriteIndented = true
                }
            );

            File.WriteAllText(_filePath, json);
        }
    }
}

// file name: ManagementController.cs

using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Authorization;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Security.Claims;

[Authorize]
public class ManagementController : Controller
{
    // ── נתיבי קבצים ──────────────────────────────────────────
    private static readonly string _incidentsPath =
        PortalPaths.UnderFiles(@"incidents.json");

    private static readonly string _chatPath =
        PortalPaths.UnderFiles(@"management_chat.json");

    // [חדש] קובץ הרשאות צוותים
    private static readonly string _teamPermissionsPath =
        PortalPaths.UnderFiles(@"team_permissions.json");

    private static readonly object _incidentsLock       = new();
    private static readonly object _chatLock            = new();
    private static readonly object _teamPermissionsLock = new();

    private static readonly JsonSerializerOptions _jsonOpts = new()
    {
        WriteIndented               = true,
        PropertyNamingPolicy        = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    // ════════════════════════════════════════════════════════
    // [חדש] ניהול הרשאות צוותים
    // ════════════════════════════════════════════════════════

    /// <summary>
    /// מחזיר את כל הגדרות הצוותים
    /// </summary>
    [HttpGet]
    [AllowAnonymous]
    public IActionResult GetTeamPermissions()
    {
        try
        {
            var perms = ReadTeamPermissions();
            return Json(new { success = true, permissions = perms });
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// מחזיר את הצוות של המשתמש הנוכחי
    /// </summary>
    [HttpGet]
    [AllowAnonymous]
    public IActionResult GetMyTeam()
    {
        try
        {
            var username = User.Identity?.Name ?? "";
            var role     = User.FindFirst(ClaimTypes.Role)?.Value ?? "";

            // NOC role = NOC team אוטומטית
            if (role == "Admin" || role == "NOC")
                return Json(new { success = true, team = "NOC" });

            var perms  = ReadTeamPermissions();
            var entry  = perms.FirstOrDefault(
                p => p.Username.Equals(username,
                     StringComparison.OrdinalIgnoreCase));

            var team = entry?.Team ?? "Dashboard";
            return Json(new { success = true, team });
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// מוסיף / מעדכן שיוך יוזר לצוות (Admin בלבד)
    /// </summary>
    [HttpPost]
    [Authorize(Roles = "Admin")]
    public IActionResult SetUserTeam([FromBody] TeamPermissionRequest request)
    {
        if (string.IsNullOrWhiteSpace(request?.Username))
            return BadRequest(new { success = false, error = "חסר שם משתמש" });

        var validTeams = new[] { "NOC", "מוקד" };
        if (!validTeams.Contains(request.Team))
            return BadRequest(new { success = false,
                                    error  = "צוות לא תקין. יש לבחור NOC או מוקד" });

        try
        {
            var perms = ReadTeamPermissions();
            var existing = perms.FirstOrDefault(
                p => p.Username.Equals(request.Username,
                     StringComparison.OrdinalIgnoreCase));

            if (existing != null)
            {
                existing.Team      = request.Team;
                existing.UpdatedAt = DateTime.UtcNow;
                existing.UpdatedBy = User.Identity?.Name ?? "";
            }
            else
            {
                perms.Add(new TeamPermission
                {
                    Username  = request.Username.Trim(),
                    Team      = request.Team,
                    UpdatedAt = DateTime.UtcNow,
                    UpdatedBy = User.Identity?.Name ?? ""
                });
            }

            WriteTeamPermissions(perms);
            return Json(new { success = true });
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { success = false, error = ex.Message });
        }
    }

    /// <summary>
    /// מסיר שיוך יוזר לצוות (Admin בלבד)
    /// </summary>
    [HttpDelete]
    [Authorize(Roles = "Admin")]
    public IActionResult RemoveUserTeam(string username)
    {
        if (string.IsNullOrWhiteSpace(username))
            return BadRequest(new { success = false, error = "חסר שם משתמש" });

        try
        {
            var perms   = ReadTeamPermissions();
            var removed = perms.RemoveAll(
                p => p.Username.Equals(username,
                     StringComparison.OrdinalIgnoreCase));

            WriteTeamPermissions(perms);
            return Json(new { success = true, removed });
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { success = false, error = ex.Message });
        }
    }

    // ════════════════════════════════════════════════════════
    // תקלות מערכתיות
    // ════════════════════════════════════════════════════════

    [HttpGet]
    [AllowAnonymous]
    public IActionResult GetIncidents()
    {
        try
        {
            var incidents = ReadIncidents();

            var sorted = incidents
                .OrderBy(i => i.Status == "resolved" ? 1 : 0)
                .ThenByDescending(i => i.CreatedAt)
                .ToList();

            return Json(new { success = true, incidents = sorted });
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { success = false, error = ex.Message });
        }
    }

    private static string? ValidateIncident(IncidentRequest? request)
    {
        if (request == null) return "חסרים פרטי תקלה";

        var required = new Dictionary<string, string?>
        {
            ["מספר"]          = request.Number,
            ["כותרת"]         = request.Title,
            ["לקוח"]          = request.Customer,
            ["השפעה"]         = request.Impact,
            ["דחיפות"]        = request.Urgency,
            ["עדיפות"]        = request.Priority,
            ["סטטוס"]         = request.Status,
            ["מערכת / שירות"] = request.SystemName,
            ["צוות מטפל"]     = request.AssignmentGroup,
            ["גורם מטפל"]     = request.Responsible
        };

        var missing = required.FirstOrDefault(
            x => string.IsNullOrWhiteSpace(x.Value));
        if (missing.Key != null)
            return "שדה חובה חסר: " + missing.Key;

        return null;
    }

    [HttpPost]
    [Authorize(Roles = "Admin,NOC")]
    public IActionResult AddIncident([FromBody] IncidentRequest request)
    {
        var error = ValidateIncident(request);
        if (error != null)
            return BadRequest(new { success = false, error });

        try
        {
            var incidents = ReadIncidents();

            if (incidents.Any(i => i.Number == request.Number!.Trim()))
                return BadRequest(
                    new { success = false, error = "מספר תקלה כבר קיים" });

            var newIncident = new Incident
            {
                Id              = Guid.NewGuid().ToString(),
                Number          = request.Number!.Trim(),
                Customer        = request.Customer!.Trim(),
                Impact          = request.Impact!.Trim(),
                Urgency         = request.Urgency!.Trim(),
                Priority        = request.Priority!.Trim(),
                AssignmentGroup = request.AssignmentGroup!.Trim(),
                Title           = request.Title!.Trim(),
                SystemName      = request.SystemName!.Trim(),
                Responsible     = request.Responsible?.Trim() ?? "",
                Status          = request.Status ?? "open",
                Details         = request.Details?.Trim() ?? "",
                Resolution      = request.Resolution?.Trim() ?? "",
                Notes           = request.Notes?.Trim() ?? "",
                // [שינוי 5] CreatedAt נקבע תמיד בשרת – לא מהקלאיינט
                CreatedAt       = DateTime.UtcNow,
                UpdatedAt       = DateTime.UtcNow,
                CreatedBy       = User.Identity?.Name ?? "unknown"
            };

            incidents.Add(newIncident);
            WriteIncidents(incidents);

            return Json(new { success = true, incident = newIncident });
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { success = false, error = ex.Message });
        }
    }

    [HttpPut]
    [Authorize(Roles = "Admin,NOC")]
    public IActionResult UpdateIncident([FromBody] IncidentRequest request)
    {
        if (string.IsNullOrWhiteSpace(request?.Id))
            return BadRequest(
                new { success = false, error = "חסר מזהה תקלה" });

        var error = ValidateIncident(request);
        if (error != null)
            return BadRequest(new { success = false, error });

        try
        {
            var incidents = ReadIncidents();
            var incident  = incidents.FirstOrDefault(i => i.Id == request.Id);

            if (incident == null)
                return NotFound(
                    new { success = false, error = "תקלה לא נמצאה" });

            if (incidents.Any(
                    i => i.Id != incident.Id &&
                         i.Number == request.Number!.Trim()))
                return BadRequest(
                    new { success = false, error = "מספר תקלה כבר קיים" });

            incident.Number          = request.Number!.Trim();
            incident.Customer        = request.Customer!.Trim();
            incident.Impact          = request.Impact!.Trim();
            incident.Urgency         = request.Urgency!.Trim();
            incident.Priority        = request.Priority!.Trim();
            incident.AssignmentGroup = request.AssignmentGroup!.Trim();
            // [שינוי 5] CreatedAt לא מתעדכן בעריכה
            incident.Title           = request.Title?.Trim()       ?? incident.Title;
            incident.SystemName      = request.SystemName?.Trim()  ?? incident.SystemName;
            incident.Responsible     = request.Responsible?.Trim() ?? incident.Responsible;
            incident.Status          = request.Status              ?? incident.Status;
            incident.Details         = request.Details?.Trim()     ?? incident.Details;
            incident.Resolution      = request.Resolution?.Trim()  ?? incident.Resolution;
            incident.Notes           = request.Notes?.Trim()       ?? incident.Notes;
            incident.UpdatedAt       = DateTime.UtcNow;

            WriteIncidents(incidents);

            return Json(new { success = true, incident });
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { success = false, error = ex.Message });
        }
    }

    [HttpDelete]
    [Authorize(Roles = "Admin,NOC")]
    public IActionResult DeleteIncident(string id)
    {
        if (string.IsNullOrWhiteSpace(id))
            return BadRequest(new { success = false, error = "חסר מזהה" });

        try
        {
            var incidents = ReadIncidents();
            var removed   = incidents.RemoveAll(i => i.Id == id);

            if (removed == 0)
                return NotFound(
                    new { success = false, error = "תקלה לא נמצאה" });

            WriteIncidents(incidents);
            return Json(new { success = true });
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { success = false, error = ex.Message });
        }
    }

    // ════════════════════════════════════════════════════════
    // צ'אט / הודעות
    // ════════════════════════════════════════════════════════

    [HttpGet]
    [AllowAnonymous]
    public IActionResult GetChatMessages(int limit = 200)
    {
        try
        {
            var messages = ReadChatMessages();

            // [שינוי 6] שומרים הכל, מציגים רק limit אחרונות
            var result = messages
                .OrderBy(m => m.CreatedAt)
                .TakeLast(limit)
                .ToList();

            return Json(new
            {
                success  = true,
                messages = result,
                total    = messages.Count   // סה"כ לאינדיקציה
            });
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { success = false, error = ex.Message });
        }
    }

    [HttpPost]
    public IActionResult AddChatMessage([FromBody] ChatMessageRequest request)
    {
        if (string.IsNullOrWhiteSpace(request?.Content))
            return BadRequest(new { success = false, error = "הודעה ריקה" });

        try
        {
            var username = User.Identity?.Name ?? "";
            var role     = User.FindFirst(ClaimTypes.Role)?.Value ?? "";

            // [שינוי 3] קבל צוות מהגדרות הצוותים
            string team;
            if (role == "Admin" || role == "NOC")
            {
                team = "NOC";
            }
            else
            {
                var perms = ReadTeamPermissions();
                var entry = perms.FirstOrDefault(
                    p => p.Username.Equals(username,
                         StringComparison.OrdinalIgnoreCase));
                team = entry?.Team ?? "מוקד";
            }

            var messages = ReadChatMessages();

            var newMessage = new ChatMessage
            {
                Id        = Guid.NewGuid().ToString(),
                Content   = request.Content.Trim(),
                Author    = request.Author?.Trim()
                            ?? username
                            ?? "אנונימי",
                Team      = team,          // [שינוי 3] מה-DB, לא מהקלאיינט
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            };

            messages.Add(newMessage);
            // [שינוי 6] שומרים את כל ההודעות ללא מחיקה
            WriteChatMessages(messages);

            return Json(new { success = true, message = newMessage });
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { success = false, error = ex.Message });
        }
    }

    [HttpPut]
    public IActionResult UpdateChatMessage([FromBody] ChatMessageRequest request)
    {
        if (string.IsNullOrWhiteSpace(request?.Id))
            return BadRequest(new { success = false, error = "חסר מזהה" });

        try
        {
            var messages = ReadChatMessages();
            var message  = messages.FirstOrDefault(m => m.Id == request.Id);

            if (message == null)
                return NotFound(
                    new { success = false, error = "הודעה לא נמצאה" });

            var currentUser = User.Identity?.Name ?? "";
            var role        = User.FindFirst(ClaimTypes.Role)?.Value ?? "";
            var isAdmin     = role == "Admin";

            // [שינוי 4] עריכה מותרת לאותו צוות
            var perms    = ReadTeamPermissions();
            var myEntry  = perms.FirstOrDefault(
                p => p.Username.Equals(currentUser,
                     StringComparison.OrdinalIgnoreCase));
            var myTeam   = (role == "Admin" || role == "NOC")
                           ? "NOC"
                           : (myEntry?.Team ?? "מוקד");

            var isSameTeam   = message.Team == myTeam;
            var isSameAuthor = message.Author.Equals(currentUser,
                                   StringComparison.OrdinalIgnoreCase);

            if (!isAdmin && !isSameTeam)
                return Forbid();

            var editedBy = isSameAuthor ? null : currentUser;

            message.Content   = request.Content?.Trim() ?? message.Content;
            message.UpdatedAt = DateTime.UtcNow;
            message.IsEdited  = true;
            // [שינוי 4] שמור מי ערך אם לא אותו יוזר
            if (!isSameAuthor)
                message.EditedBy = currentUser;

            WriteChatMessages(messages);

            return Json(new { success = true, message });
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { success = false, error = ex.Message });
        }
    }

    [HttpDelete]
    public IActionResult DeleteChatMessage(string id)
    {
        if (string.IsNullOrWhiteSpace(id))
            return BadRequest(new { success = false, error = "חסר מזהה" });

        try
        {
            var messages = ReadChatMessages();
            var message  = messages.FirstOrDefault(m => m.Id == id);

            if (message == null)
                return NotFound(
                    new { success = false, error = "הודעה לא נמצאה" });

            var currentUser = User.Identity?.Name ?? "";
            var role        = User.FindFirst(ClaimTypes.Role)?.Value ?? "";
            var isAdmin     = role == "Admin";

            // [שינוי 4] מחיקה מותרת לאותו צוות
            var perms   = ReadTeamPermissions();
            var myEntry = perms.FirstOrDefault(
                p => p.Username.Equals(currentUser,
                     StringComparison.OrdinalIgnoreCase));
            var myTeam  = (role == "Admin" || role == "NOC")
                          ? "NOC"
                          : (myEntry?.Team ?? "מוקד");

            if (!isAdmin && message.Team != myTeam)
                return Forbid();

            messages.RemoveAll(m => m.Id == id);
            WriteChatMessages(messages);

            return Json(new { success = true });
        }
        catch (Exception ex)
        {
            return StatusCode(500, new { success = false, error = ex.Message });
        }
    }

    // ════════════════════════════════════════════════════════
    // קריאה / כתיבה
    // ════════════════════════════════════════════════════════

    private List<Incident> ReadIncidents()
    {
        lock (_incidentsLock)
        {
            if (!System.IO.File.Exists(_incidentsPath))
                return new List<Incident>();
            var json = System.IO.File.ReadAllText(_incidentsPath);
            if (string.IsNullOrWhiteSpace(json))
                return new List<Incident>();
            
            try  // ← הוסף
            {
                return JsonSerializer.Deserialize<List<Incident>>(
                    json, _jsonOpts) ?? new List<Incident>();
            }
            catch
            {
                return new List<Incident>();
            }
        }
    }

    private void WriteIncidents(List<Incident> incidents)
    {
        lock (_incidentsLock)
        {
            Directory.CreateDirectory(
                Path.GetDirectoryName(_incidentsPath)!);
            System.IO.File.WriteAllText(
                _incidentsPath,
                JsonSerializer.Serialize(incidents, _jsonOpts));
        }
    }

    private List<ChatMessage> ReadChatMessages()
    {
        lock (_chatLock)
        {
            if (!System.IO.File.Exists(_chatPath))
                return new List<ChatMessage>();
            var json = System.IO.File.ReadAllText(_chatPath);
            if (string.IsNullOrWhiteSpace(json))
                return new List<ChatMessage>();
            return JsonSerializer.Deserialize<List<ChatMessage>>(
                json, _jsonOpts) ?? new List<ChatMessage>();
        }
    }

    private void WriteChatMessages(List<ChatMessage> messages)
    {
        lock (_chatLock)
        {
            Directory.CreateDirectory(
                Path.GetDirectoryName(_chatPath)!);
            System.IO.File.WriteAllText(
                _chatPath,
                JsonSerializer.Serialize(messages, _jsonOpts));
        }
    }

    private List<TeamPermission> ReadTeamPermissions()
    {
        lock (_teamPermissionsLock)
        {
            if (!System.IO.File.Exists(_teamPermissionsPath))
                return new List<TeamPermission>();
            var json = System.IO.File.ReadAllText(_teamPermissionsPath);
            if (string.IsNullOrWhiteSpace(json))
                return new List<TeamPermission>();
            
            try  // ← הוסף try/catch - אם הקובץ פגום לא יקרוס
            {
                return JsonSerializer.Deserialize<List<TeamPermission>>(
                    json, _jsonOpts) ?? new List<TeamPermission>();
            }
            catch
            {
                return new List<TeamPermission>();
            }
        }
    }

    private void WriteTeamPermissions(List<TeamPermission> perms)
    {
        lock (_teamPermissionsLock)
        {
            Directory.CreateDirectory(
                Path.GetDirectoryName(_teamPermissionsPath)!);
            System.IO.File.WriteAllText(
                _teamPermissionsPath,
                JsonSerializer.Serialize(perms, _jsonOpts));
        }
    }
}

// ════════════════════════════════════════════════════════
// מודלים
// ════════════════════════════════════════════════════════

public class Incident
{
    public string   Id              { get; set; } = "";
    public string   Number          { get; set; } = "";
    public string   Customer        { get; set; } = "";
    public string   Impact          { get; set; } = "";
    public string   Urgency         { get; set; } = "";
    public string   Priority        { get; set; } = "";
    public string   AssignmentGroup { get; set; } = "";
    public string   Title           { get; set; } = "";
    public string   SystemName      { get; set; } = "";
    public string   Responsible     { get; set; } = "";
    public string   Status          { get; set; } = "open";
    public string   Details         { get; set; } = "";
    public string   Resolution      { get; set; } = "";
    public string   Notes           { get; set; } = "";
    public string   CreatedBy       { get; set; } = "";
    public DateTime CreatedAt       { get; set; }
    public DateTime UpdatedAt       { get; set; }
}

public class ChatMessage
{
    public string   Id        { get; set; } = "";
    public string   Content   { get; set; } = "";
    public string   Author    { get; set; } = "";
    public string   Team      { get; set; } = "";
    public bool     IsEdited  { get; set; } = false;
    // [חדש] מי ערך אם שונה מהמחבר
    public string?  EditedBy  { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

public class IncidentRequest
{
    public string?   Id              { get; set; }
    public string?   Number          { get; set; }
    public string?   Customer        { get; set; }
    public string?   Impact          { get; set; }
    public string?   Urgency         { get; set; }
    public string?   Priority        { get; set; }
    public string?   AssignmentGroup { get; set; }
    // [שינוי 5] CreatedAt הוסר מהבקשה – נקבע בשרת
    public string?   Title           { get; set; }
    public string?   SystemName      { get; set; }
    public string?   Responsible     { get; set; }
    public string?   Status          { get; set; }
    public string?   Details         { get; set; }
    public string?   Resolution      { get; set; }
    public string?   Notes           { get; set; }
}

public class ChatMessageRequest
{
    public string? Id      { get; set; }
    public string? Content { get; set; }
    public string? Author  { get; set; }
    public string? Team    { get; set; }
}

// [חדש] מודל הרשאות צוותים
public class TeamPermission
{
    public string   Username  { get; set; } = "";
    public string   Team      { get; set; } = "מוקד"; // "NOC" | "מוקד"
    public string   UpdatedBy { get; set; } = "";
    public DateTime UpdatedAt { get; set; }
}

// [חדש] בקשת שיוך לצוות
public class TeamPermissionRequest
{
    public string? Username { get; set; }
    public string? Team     { get; set; }
}

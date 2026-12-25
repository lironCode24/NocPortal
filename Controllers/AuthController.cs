using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NocPortal.Models;
using NocPortal.Services;
using System.Security.Claims;
using System.Text.Json;

namespace NocPortal.Controllers
{
    public class AuthController : Controller
    {
        private readonly UserService          _userService;
        private readonly AuditLogService      _auditLog;
        private readonly EmailService         _emailService;
        private readonly PasswordResetService _resetService;
        private readonly ILogger<AuthController> _logger;
        private readonly SecretsService _secrets;

         public AuthController(
            UserService             userService,
            AuditLogService         auditLog,
            EmailService            emailService,
            PasswordResetService    resetService,
            ILogger<AuthController> logger,SecretsService secrets)
        {
            _userService  = userService;
            _auditLog     = auditLog;
            _emailService = emailService;
            _resetService = resetService;
            _logger       = logger;
            _secrets           = secrets;
        }

        // ── Browser Required ───────────────────────────────────────────
        [HttpGet]
        [AllowAnonymous]
        public IActionResult BrowserRequired()
            => Content("נדרש דפדפן Chrome", "text/plain; charset=utf-8");

        // ── עזר: שליפת IP ─────────────────────────────────────────────
        private string GetClientIp()
            => HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";

        // ── Login GET ──────────────────────────────────────────────
        [HttpGet]
        public async Task<IActionResult> Login(string? returnUrl = null)
        {

            //  קרא כל Header בנפרד ובדוק אם ריק
            var ssoUsername =
                // נסה X-Remote-User
                (!string.IsNullOrWhiteSpace(Request.Headers["X-Remote-User"]))
                    ? Request.Headers["X-Remote-User"].ToString().Trim()
                // נסה REMOTE_USER
                : (!string.IsNullOrWhiteSpace(Request.Headers["REMOTE_USER"]))
                    ? Request.Headers["REMOTE_USER"].ToString().Trim()
                // נסה X-Forwarded-User
                : (!string.IsNullOrWhiteSpace(Request.Headers["X-Forwarded-User"]))
                    ? Request.Headers["X-Forwarded-User"].ToString().Trim()
                // נסה uid (שם שמופיע בלוגים שלך!)
                : (!string.IsNullOrWhiteSpace(Request.Headers["uid"]))
                    ? Request.Headers["uid"].ToString().Trim()
                // נסה X-Auth-User
                : (!string.IsNullOrWhiteSpace(Request.Headers["X-Auth-User"]))
                    ? Request.Headers["X-Auth-User"].ToString().Trim()
                : null;

            if (!string.IsNullOrWhiteSpace(ssoUsername))
            {
                return await HandleSsoLogin(ssoUsername, returnUrl);
            }

            if (User.Identity?.IsAuthenticated == true)
            {
                var role = User.FindFirstValue(ClaimTypes.Role) ?? "";

                if (role == "NOC" || role == "Admin")
                    return RedirectToAction("Index", "Home");

                if (role == "Dashboard")
                    return RedirectToAction("Index", "Dashboards");

                return RedirectToAction("Index", "Home");
            }
            return View(new LoginViewModel());
        }

        // ══════════════════════════════════════════════════════════════
        // SSO LOGIN - כניסה אוטומטית דרך F5
        // ══════════════════════════════════════════════════════════════
        private async Task<IActionResult> HandleSsoLogin(string ssoUsername,string? returnUrl = null)
        {
            ssoUsername = ssoUsername.Trim();

            // ── חפש משתמש קיים ───────────────────────────────────────
            var user = _userService.GetUserByUsername(ssoUsername);
            if (user == null)
            {
                var hebrewName = GetHebrewNameFromPhoneDirectory(ssoUsername);

                // ── NEW: אם לא נמצא שם עברי - לא יוצרים משתמש, מתנתקים וחוזרים ──
                if (string.IsNullOrWhiteSpace(hebrewName))
                {
                    _auditLog.Log(new AuditLogEntry
                    {
                        EventType = "SSO_NAME_NOT_FOUND",
                        Username  = ssoUsername,
                        UserId    = "",
                        IpAddress = GetClientIp(),
                        Details   = $"SSO: לא נמצא שם עברי למשתמש חדש '{ssoUsername}' - בוטלה יצירת משתמש",
                        Success   = false
                    });

                    await HttpContext.SignOutAsync(
                        CookieAuthenticationDefaults.AuthenticationScheme);

                    if (!string.IsNullOrEmpty(returnUrl) && Url.IsLocalUrl(returnUrl))
                        return Redirect(returnUrl);

                    return View("Login", new LoginViewModel
                    {
                        ErrorMessage = "לא נמצא שם עברי במערכת. פנה למנהל מערכת."
                    });
                }

                var (created, msg) = _userService.CreateSsoUser(
                    ssoUsername,
                    role:        "Dashboard",
                    displayName: hebrewName);

                if (!created)
                {
                    _logger.LogError(
                        "SSO: יצירת משתמש {Username} נכשלה: {Msg}",
                        ssoUsername, msg);

                    return View("Login", new LoginViewModel
                    {
                        ErrorMessage = "שגיאה בכניסה אוטומטית. פנה למנהל מערכת."
                    });
                }

                user = _userService.GetUserByUsername(ssoUsername);
            }
            else
            {
                bool displayNameLooksLikeUsername =
                    string.Equals(
                        user.DisplayName?.Trim(),
                        user.Username?.Trim(),
                        StringComparison.OrdinalIgnoreCase)
                    || string.IsNullOrWhiteSpace(user.DisplayName)
                    || !user.DisplayName!.Contains(' ');

                if (displayNameLooksLikeUsername)
                {
                    var hebrewName = GetHebrewNameFromPhoneDirectory(ssoUsername);

                    if (!string.IsNullOrWhiteSpace(hebrewName) &&
                        !string.Equals(hebrewName, ssoUsername,
                            StringComparison.OrdinalIgnoreCase))
                    {
                        var oldDisplayName = user.DisplayName;
                        user.DisplayName = hebrewName;
                        _userService.Update(user);

                        _auditLog.Log(new AuditLogEntry
                        {
                            EventType = "SSO_NAME_UPDATED",
                            Username  = ssoUsername,
                            UserId    = user.Id,
                            IpAddress = GetClientIp(),
                            Details   = $"SSO: עודכן DisplayName: '{oldDisplayName}' → '{hebrewName}'",
                            Success   = true
                        });
                    }
                    else
                    {
                        //  לוג כשלא נמצא שם עברי
                        _auditLog.Log(new AuditLogEntry
                        {
                            EventType = "SSO_DEBUG",
                            Username  = ssoUsername,
                            UserId    = user.Id,
                            IpAddress = GetClientIp(),
                            Details   = $"SSO: לא נמצא שם עברי עבור '{ssoUsername}' - נשאר: '{user.DisplayName}'",
                            Success   = false
                        });
                    }
                }
            }

            if (user == null)
            {
                return View("Login", new LoginViewModel
                {
                    ErrorMessage = "שגיאה בכניסה. פנה למנהל מערכת."
                });
            }

            // ── בנה Claims ───────────────────────────────────────────
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.Name,       user.Username),
                new Claim(ClaimTypes.Role,       user.Role.ToString()),
                new Claim("DisplayName",         user.DisplayName),
                new Claim("UserId",              user.Id),
                new Claim("MustChangePassword",  user.MustChangePassword.ToString()),
                new Claim("SsoLogin",            "true")
            };

            if (user.AllowedDashboards?.Any() == true)
                foreach (var dashboardId in user.AllowedDashboards)
                    claims.Add(new Claim("AllowedDashboard", dashboardId));

            var identity  = new ClaimsIdentity(
                claims,
                CookieAuthenticationDefaults.AuthenticationScheme);
            var principal = new ClaimsPrincipal(identity);

            await HttpContext.SignInAsync(
                CookieAuthenticationDefaults.AuthenticationScheme,
                principal,
                new AuthenticationProperties
                {
                    IsPersistent = true,
                    ExpiresUtc   = DateTimeOffset.UtcNow.AddHours(8)
                });

            _auditLog.Log(new AuditLogEntry
            {
                EventType = AuditEventTypes.Login,
                Username  = user.Username,
                UserId    = user.Id,
                IpAddress = GetClientIp(),
                Details   = $"כניסת SSO דרך F5 | Role: {user.Role} | DisplayName: {user.DisplayName}",
                Success   = true
            });

            var role = user.Role.ToString();

            // ── Redirect לפי ReturnUrl או Role ──────────────────────
            if (!string.IsNullOrEmpty(returnUrl) && Url.IsLocalUrl(returnUrl))
                return Redirect(returnUrl); // ← תיקון: חזור ל-ReturnUrl

            if (role == "Admin" || role == "NOC")
                return RedirectToAction("Index", "Home");

            return RedirectToAction("Index", "Dashboards");
        }

        // ── עזר: חפש שם עברי בספר הטלפונים לפי username ─────────────
        // Returns null if Hebrew name was not found (instead of falling back to username)
        private string? GetHebrewNameFromPhoneDirectory(string username)
        {
            try
            {
                var csvPath = PortalPaths.UnderFiles(@"phone_directory.csv");

                if (!System.IO.File.Exists(csvPath))
                {
                    _auditLog.Log(new AuditLogEntry
                    {
                        EventType = AuditEventTypes.LoginFailed,
                        Username  = username,
                        UserId    = "",
                        IpAddress = GetClientIp(),
                        Details   = $"CSV: קובץ לא נמצא בנתיב: {csvPath}",
                        Success   = false
                    });
                    return null; // ← changed from "return username"
                }

                //  קרא עם UTF8 עם BOM
                var lines = System.IO.File.ReadAllLines(
                    csvPath,
                    new System.Text.UTF8Encoding(encoderShouldEmitUTF8Identifier: false));

                if (lines.Length < 2) return null; // ← changed

                var headerLine = lines[0];

                //  נקה את כל סוגי ה-BOM האפשריים מהשורה כולה
                headerLine = headerLine
                    .Replace("\uFEFF", "")   // UTF-8 BOM
                    .Replace("\u200B", "")   // Zero-width space
                    .Replace("\u200F", "")   // Right-to-left mark
                    .Replace("\u200E", "")   // Left-to-right mark
                    .Trim();

                var headers = headerLine.Split(',');
                int colName     = -1;
                int colEmail    = -1;
                int colUserName = -1;

                for (int i = 0; i < headers.Length; i++)
                {
                    //  נקה כל עמודת כותרת בנפרד
                    var h = headers[i]
                        .Trim()
                        .Trim('"')
                        .Replace("\uFEFF", "")
                        .Replace("\u200B", "")
                        .Replace("\u200F", "")
                        .Replace("\u200E", "")
                        .Trim();

                    //  השוואה גמישה - Contains במקום ==
                    if (h.Contains("שם מלא"))              colName     = i;
                    if (h == "שם מלא")                     colName     = i; // מדויק

                    var hLower = h.ToLowerInvariant();
                    if (hLower.Contains("mail") ||
                        hLower.Contains("מייל"))            colEmail    = i;
                    if (hLower == "username"    ||
                        hLower == "user name"   ||
                        hLower == "user_name"   ||
                        hLower == "יוזר")                   colUserName = i;
                }

                if (colName == -1)
                {
                    _auditLog.Log(new AuditLogEntry
                    {
                        EventType = AuditEventTypes.LoginFailed,
                        Username  = username,
                        UserId    = "",
                        IpAddress = GetClientIp(),
                        Details   = $"CSV: עמודת 'שם מלא' לא נמצאה! " +
                                    $"כותרות: {string.Join(" | ", headers.Select(h => $"'{h.Trim()}'"))}",
                        Success   = false
                    });
                    return null; // ← changed
                }

                var normalizedUser = username.Trim().ToLowerInvariant();

                for (int i = 1; i < lines.Length; i++)
                {
                    if (string.IsNullOrWhiteSpace(lines[i])) continue;

                    var cols = lines[i].Split(',');

                    // ─── חיפוש לפי עמודת username ──────────────────────────
                    if (colUserName >= 0 && colUserName < cols.Length)
                    {
                        var colUser = cols[colUserName]
                            .Trim()
                            .Trim('"')
                            .ToLowerInvariant();

                        if (string.Equals(
                                colUser, normalizedUser,
                                StringComparison.OrdinalIgnoreCase))
                        {
                            var name = colName < cols.Length
                                ? cols[colName].Trim().Trim('"') : "";

                            if (!string.IsNullOrWhiteSpace(name))
                            {
                                return name;
                            }
                        }
                    }

                    // ─── fallback: חיפוש לפי מייל ──────────────────────────
                    if (colEmail >= 0 && colEmail < cols.Length)
                    {
                        var email = cols[colEmail].Trim().Trim('"');
                        var atIdx = email.IndexOf('@');
                        if (atIdx > 0)
                        {
                            var emailUser = email[..atIdx].ToLowerInvariant();
                            if (string.Equals(
                                    emailUser, normalizedUser,
                                    StringComparison.OrdinalIgnoreCase))
                            {
                                var name = colName < cols.Length
                                    ? cols[colName].Trim().Trim('"') : "";

                                if (!string.IsNullOrWhiteSpace(name))
                                {
                                    return name;
                                }
                            }
                        }
                    }
                }

                _auditLog.Log(new AuditLogEntry
                {
                    EventType = AuditEventTypes.LoginFailed,
                    Username  = username,
                    UserId    = "",
                    IpAddress = GetClientIp(),
                    Details   = $"CSV: לא נמצא '{normalizedUser}' אחרי {lines.Length - 1} שורות",
                    Success   = false
                });

                return null; // ← changed from "return username"
            }
            catch (Exception ex)
            {
                _auditLog.Log(new AuditLogEntry
                {
                    EventType = AuditEventTypes.LoginFailed,
                    Username  = username,
                    UserId    = "",
                    IpAddress = GetClientIp(),
                    Details   = $"CSV Exception: {ex.Message}",
                    Success   = false
                });

                _logger.LogWarning(
                    "GetHebrewNameFromPhoneDirectory שגיאה: {Err}", ex.Message);
                return null; // ← changed from "return username"
            }
        }

        // ══════════════════════════════════════════════════════════════
        // ADMIN - הוספת משתמש ידנית (עם נתונים מספר טלפונים)
        // ══════════════════════════════════════════════════════════════
        [HttpPost]
        [Authorize(Roles = "Admin")]
        [ValidateAntiForgeryToken]
        public async Task<IActionResult> AddUserManually(AddUserManuallyViewModel model)
        {
            if (!ModelState.IsValid)
            {
                TempData["Error"] = "נתונים לא תקינים";
                return RedirectToAction("Users");
            }

            // ─── בדוק אם המשתמש כבר קיים ──────────────────────────────
            var existingUser = _userService.GetUserByUsername(model.Username?.Trim() ?? "");
            if (existingUser != null)
            {
                TempData["Error"] = $"משתמש עם שם המשתמש '{model.Username}' כבר קיים";
                return RedirectToAction("Users");
            }

            // ─── צור משתמש חדש (SSO-style, ללא סיסמה) ────────────────
            var (created, msg) = _userService.CreateSsoUser(
                model.Username!.Trim(),
                role:        model.Role ?? "Dashboard",
                displayName: model.DisplayName?.Trim() ?? model.Username.Trim());

            if (!created)
            {
                TempData["Error"] = $"יצירת משתמש נכשלה: {msg}";
                return RedirectToAction("Users");
            }

            // ─── עדכן מייל אם הועבר ────────────────────────────────────
            var newUser = _userService.GetUserByUsername(model.Username.Trim());

            if (newUser != null && !string.IsNullOrWhiteSpace(model.Email))
            {
                newUser.Email      = model.Email.Trim();
                newUser.IsApproved = true; // מנהל מוסיף - אושר אוטומטית
                _userService.Update(newUser);
            }
            else if (newUser != null)
            {
                newUser.IsApproved = true;
                _userService.Update(newUser);
            }

            _auditLog.Log(new AuditLogEntry
            {
                EventType   = "USER_ADDED_MANUALLY",
                Username    = model.Username,
                UserId      = newUser?.Id ?? "",
                PerformedBy = User.FindFirstValue(ClaimTypes.Name) ?? "Admin",
                IpAddress   = GetClientIp(),
                Details     = $"משתמש נוסף ידנית | DisplayName: {model.DisplayName} | Email: {model.Email} | Role: {model.Role}",
                Success     = true
            });

            TempData["Success"] = $"המשתמש '{model.DisplayName}' נוסף בהצלחה";
            return RedirectToAction("Users");
        }

        // ── Login POST ─────────────────────────────────────────────────
        [HttpPost]
        [ValidateAntiForgeryToken]
        public async Task<IActionResult> Login(
            LoginViewModel model, string? returnUrl = null)
        {
            if (!ModelState.IsValid)
                return View(model);

            if (!_userService.ValidateUser(
                    model.Username, model.Password,
                    out var user, out var errorMessage))
            {
                _auditLog.Log(new AuditLogEntry
                {
                    EventType = AuditEventTypes.LoginFailed,
                    Username  = model.Username,
                    UserId    = "",
                    IpAddress = GetClientIp(),
                    Details   = errorMessage,
                    Success   = false
                });

                model.ErrorMessage = errorMessage;
                return View(model);
            }

            // ── בנה Claims ────────────────────────────────────────────
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.Name,   user!.Username),
                new Claim(ClaimTypes.Role,   user.Role.ToString()),
                new Claim("DisplayName",     user.DisplayName),
                new Claim("UserId",          user.Id),
                // ── הוסף claim לסיסמה זמנית ──────────────────────────
                new Claim("MustChangePassword",
                        user.MustChangePassword.ToString())
            };

            if (user.AllowedDashboards?.Any() == true)
                foreach (var dashboardId in user.AllowedDashboards)
                    claims.Add(new Claim("AllowedDashboard", dashboardId));

            var identity  = new ClaimsIdentity(
                claims, CookieAuthenticationDefaults.AuthenticationScheme);
            var principal = new ClaimsPrincipal(identity);

            await HttpContext.SignInAsync(
                CookieAuthenticationDefaults.AuthenticationScheme,
                principal,
                new AuthenticationProperties
                {
                    IsPersistent = true,
                    ExpiresUtc   = DateTimeOffset.UtcNow.AddHours(8)
                });

            _auditLog.Log(new AuditLogEntry
            {
                EventType = AuditEventTypes.Login,
                Username  = user.Username,
                UserId    = user.Id,
                IpAddress = GetClientIp(),
                Details   = $"כניסה מוצלחת | Role: {user.Role}" +
                            (user.MustChangePassword ? " | סיסמה זמנית" : ""),
                Success   = true
            });

            // ── בדוק אם נדרש שינוי סיסמה ─────────────────────────────
            // ← זה הלוגיק החדש: מעביר ישירות למסך שינוי סיסמה
            if (user.MustChangePassword)
            {
                TempData["ForceChangePassword"] =
                    "הסיסמה שלך אופסה על ידי מנהל המערכת. " +
                    "עליך להגדיר סיסמה חדשה לפני הכניסה למערכת.";
                return RedirectToAction("ChangePassword", "Auth");
            }

            // ── Redirect לפי Role ──────────────────────────────────────
            var role = user.Role.ToString();

            if (role == "Admin" || role == "NOC")
                return RedirectToAction("Index", "Home");

            if (role == "Dashboard")
                return RedirectToAction("Index", "Dashboards");

            if (!string.IsNullOrEmpty(returnUrl) && Url.IsLocalUrl(returnUrl))
                return Redirect(returnUrl);

            return RedirectToAction("Index", "Home");
        }

        // ── Logout ─────────────────────────────────────────────────────
        [HttpPost]
        [ValidateAntiForgeryToken]
        public async Task<IActionResult> Logout()
        {
            // שמור פרטים לפני יציאה
            var username = User.FindFirstValue(ClaimTypes.Name) ?? "unknown";
            var userId   = User.FindFirstValue("UserId")        ?? "";

            _auditLog.Log(new AuditLogEntry
            {
                EventType = AuditEventTypes.Logout,
                Username  = username,
                UserId    = userId,
                IpAddress = GetClientIp(),
                Details   = "יציאה מהמערכת",
                Success   = true
            });

            await HttpContext.SignOutAsync(
                CookieAuthenticationDefaults.AuthenticationScheme);

            return RedirectToAction("Login");
        }

        // ── Register GET ───────────────────────────────────────────────
        [HttpGet]
        public IActionResult Register()
            => View(new RegisterViewModel());

        // ── Register POST ──────────────────────────────────────────────
        [HttpPost]
        [ValidateAntiForgeryToken]
        public async Task<IActionResult> Register(RegisterViewModel model)
        {
            var (success, message) = _userService.RegisterUser(model);

            _auditLog.Log(new AuditLogEntry
            {
                EventType = AuditEventTypes.Register,
                Username  = model.Username,
                UserId    = "",
                IpAddress = GetClientIp(),
                Details   = success
                    ? "הרשמה חדשה - ממתין לאישור"
                    : $"הרשמה נכשלה: {message}",
                Success   = success
            });

            if (!success)
            {
                model.ErrorMessage = message;
                return View(model);
            }

            // ── שלח מייל לאדמינים על הרשמה חדשה ─────────────────────
            var adminPanelUrl = "https://nocport-p1apw1/Auth/Users";

            await _emailService.SendNewRegistrationToAdminsAsync(
                model.Username,
                model.DisplayName,
                model.Email ?? "",
                adminPanelUrl);

            model.SuccessMessage = message;
            return View(model);
        }

        // ── Admin Panel — מסך ניהול ראשי ──────────────────────────────
        [HttpGet]
        [Authorize(Roles = "Admin")]
        public IActionResult AdminPanel()
        {
            ViewBag.AllUsers        = _userService.GetAllUsers();
            ViewBag.UnapprovedUsers = _userService.GetUnapprovedUsers();
            // מציג את מסך הניהול הראשי החדש
            return View("AdminDashboard");
        }

        // ── ניהול משתמשים — View נפרד ─────────────────────────────────
        [HttpGet]
        [Authorize(Roles = "Admin")]
        [Route("Auth/Users")]
        public IActionResult Users()
        {
            ViewBag.AllUsers        = _userService.GetAllUsers();
            ViewBag.UnapprovedUsers = _userService.GetUnapprovedUsers();
            // מציג את ה-View הקיים של ניהול משתמשים
            return View("AdminPanel");
        }

        [HttpGet]
        public IActionResult GetAllUsers([FromQuery] string? scope)
        {
            if (!TryGetUsersPermissionPath(scope, out var permissionsPath, out var allowLegacyAdmins))
                return BadRequest(new { success = false, error = "תחום לא תקין" });

            try
            {
                if (!CanManageUsers(permissionsPath, allowLegacyAdmins))
                    return Json(new { success = false, error = "אין הרשאה" });

                var users = _userService.GetAllUsers()
                    .Select(u => new
                    {
                        username = u.Username,
                        displayName = u.DisplayName ?? u.Username,
                        role = u.Role.ToString()
                    })
                    .OrderBy(u => u.displayName)
                    .ToList();

                return Json(new { success = true, users });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Failed to retrieve users for scope {Scope}", scope);
                return Json(new { success = false, error = ex.Message });
            }
        }

        private bool TryGetUsersPermissionPath(
            string? scope,
            out string permissionsPath,
            out bool allowLegacyAdmins)
        {
            allowLegacyAdmins = false;
            var fileName = scope?.ToLowerInvariant() switch
            {
                "datacenter" => "datacenter_permissions.json",
                "servers" => "servers_permissions.json",
                "catalog" => "catalog_permissions.json",
                "suite" => "suite_permissions.json",
                _ => null
            };

            if (fileName == null)
            {
                permissionsPath = string.Empty;
                return false;
            }

            allowLegacyAdmins = scope!.Equals("suite", StringComparison.OrdinalIgnoreCase) == false;
            permissionsPath = PortalPaths.UnderFiles(fileName);
            return true;
        }

        private bool CanManageUsers(string permissionsPath, bool allowLegacyAdmins)
        {
            var role = User?.FindFirst("role")?.Value
                ?? User?.FindFirst(ClaimTypes.Role)?.Value
                ?? string.Empty;
            if (User?.IsInRole("Admin") == true ||
                User?.IsInRole("admin") == true ||
                role.Equals("Admin", StringComparison.OrdinalIgnoreCase))
                return true;

            var username = User?.Identity?.Name
                ?? User?.FindFirst("username")?.Value
                ?? string.Empty;
            if (username.Contains('\\'))
                username = username.Split('\\').Last();
            username = username.Trim();

            if (string.IsNullOrWhiteSpace(username))
                return false;

            var admins = System.IO.File.Exists(permissionsPath)
                ? JsonSerializer.Deserialize<UserListPermissions>(
                    System.IO.File.ReadAllText(permissionsPath),
                    new JsonSerializerOptions { PropertyNameCaseInsensitive = true })?.Admins
                    ?? new List<string>()
                : new List<string> { "talyoh" };

            if (admins.Contains(username, StringComparer.OrdinalIgnoreCase))
                return true;

            return allowLegacyAdmins &&
                new[] { "talyoh", "admin", "administrator" }
                    .Contains(username, StringComparer.OrdinalIgnoreCase);
        }

        private sealed class UserListPermissions
        {
            public List<string> Admins { get; set; } = new();
        }

        // ── API: Get All Users (לבחירת הרשאות) ────────────────────────
        [HttpGet]
        [Authorize(Roles = "Admin")]
        public IActionResult GetAllUsersForPermissions()
        {
            var users = _userService.GetAllUsers()
                .Where(u => u.IsApproved && u.Role.ToString() == "Dashboard") 
                .Select(u => new
                {
                    id          = u.Id,
                    username    = u.Username,
                    displayName = u.DisplayName,
                    role        = u.Role.ToString(),
                    email       = u.Email ?? ""
                })
                .OrderBy(u => u.displayName)
                .ToList();

            return Json(new { success = true, users });
        }

        // ── Approve User ───────────────────────────────────────────────
        [HttpPost]
        [Authorize(Roles = "Admin")]
        [ValidateAntiForgeryToken]
        public async Task<IActionResult> ApproveUser(string userId)
        {
            var targetUser = _userService.GetUserById(userId);
            _userService.ApproveUser(userId);

            _auditLog.Log(new AuditLogEntry
            {
                EventType   = AuditEventTypes.UserApproved,
                Username    = targetUser?.Username ?? userId,
                UserId      = userId,
                PerformedBy = User.FindFirstValue(ClaimTypes.Name) ?? "Admin",
                IpAddress   = GetClientIp(),
                Details     = $"משתמש אושר על ידי " +
                            $"{User.FindFirstValue(ClaimTypes.Name)}",
                Success     = true
            });

            // ── שלח מייל למשתמש על אישור החשבון ─────────────────────
            if (targetUser != null && !string.IsNullOrEmpty(targetUser.Email))
            {
                var loginUrl = Url.Action("Login", "Auth", null, Request.Scheme)!;

                await _emailService.SendAccountApprovedEmailAsync(
                    targetUser.Email,
                    targetUser.DisplayName,
                    loginUrl);
            }

            TempData["Success"] = "המשתמש אושר בהצלחה";
            return RedirectToAction("Users");
        }

        // ── Delete User ────────────────────────────────────────────────
        [HttpPost]
        [Authorize(Roles = "Admin")]
        [ValidateAntiForgeryToken]
        public async Task<IActionResult> DeleteUser(
            string userId,
            bool sendRejectionEmail = false)
        {
            var targetUser = _userService.GetUserById(userId);

            // ── שלח מייל דחייה רק אם המשתמש טרם אושר וסומן לשליחה ──
            var shouldNotifyRejection = sendRejectionEmail      // ← שינוי
                                        && targetUser != null
                                        && !targetUser.IsApproved
                                        && !string.IsNullOrEmpty(targetUser.Email);

            _userService.DeleteUser(userId);

            _auditLog.Log(new AuditLogEntry
            {
                EventType   = AuditEventTypes.UserDeleted,
                Username    = targetUser?.Username ?? userId,
                UserId      = userId,
                PerformedBy = User.FindFirstValue(ClaimTypes.Name) ?? "Admin",
                IpAddress   = GetClientIp(),
                Details     = $"משתמש נמחק על ידי " +
                            $"{User.FindFirstValue(ClaimTypes.Name)}" +
                            (shouldNotifyRejection ? " | מייל דחייה נשלח" : ""),
                Success     = true
            });

            if (shouldNotifyRejection)
            {
                await _emailService.SendAccountRejectedEmailAsync(
                    targetUser!.Email!,
                    targetUser.DisplayName);
            }

            TempData["Success"] = shouldNotifyRejection
                ? "המשתמש נדחה ומייל נשלח אליו"
                : "המשתמש נמחק בהצלחה";

            return RedirectToAction("Users");
        }

        // ── Change Role ────────────────────────────────────────────────
        [HttpPost]
        [Authorize(Roles = "Admin")]
        [ValidateAntiForgeryToken]
        public IActionResult ChangeRole(string userId, string newRole)
        {
            var targetUser         = _userService.GetUserById(userId);
            var (success, message) = _userService.ChangeRole(userId, newRole);

            _auditLog.Log(new AuditLogEntry
            {
                EventType   = AuditEventTypes.RoleChanged,
                Username    = targetUser?.Username ?? userId,
                UserId      = userId,
                PerformedBy = User.FindFirstValue(ClaimTypes.Name) ?? "Admin",
                IpAddress   = GetClientIp(),
                Details     = success
                    ? $"Role שונה ל-{newRole}"
                    : $"שינוי Role נכשל: {message}",
                Success     = success
            });

            if (success) TempData["Success"] = message;
            else         TempData["Error"]   = message;

            return RedirectToAction("Users");
        }

        // ── Update Dashboard Permissions ───────────────────────────────
        [HttpPost]
        [Authorize(Roles = "Admin")]
        [ValidateAntiForgeryToken]
        public IActionResult UpdateDashboardPermissions(
            string userId, [FromForm] List<string> dashboardIds)
        {
            var targetUser         = _userService.GetUserById(userId);
            var (success, message) = _userService
                .UpdateDashboardPermissions(userId, dashboardIds);

            _auditLog.Log(new AuditLogEntry
            {
                EventType   = AuditEventTypes.PermissionsChanged,
                Username    = targetUser?.Username ?? userId,
                UserId      = userId,
                PerformedBy = User.FindFirstValue(ClaimTypes.Name) ?? "Admin",
                IpAddress   = GetClientIp(),
                Details     = success
                    ? $"הרשאות דשבורד עודכנו: " +
                      $"{string.Join(", ", dashboardIds)}"
                    : $"עדכון הרשאות נכשל: {message}",
                Success     = success
            });

            if (success) TempData["Success"] = message;
            else         TempData["Error"]   = message;

            return RedirectToAction("Users");
        }

        // ── Audit Log Viewer (Admin only) ──────────────────────────────
        [HttpGet]
        [Authorize(Roles = "Admin")]
        public IActionResult AuditLog(
            string? filterType     = null,
            string? filterUsername = null,
            string? filterDetails  = null,    // ← חדש
            string? filterDateFrom = null,    // ← חדש
            string? filterDateTo   = null,    // ← חדש
            string? filterStatus   = null,    // ← חדש
            int     page           = 1,
            int     pageSize       = 50)
        {
            // ── שליפת כל הלוגים לסטטיסטיקה (ללא פילטרים) ─────────────
            var allLogs = _auditLog.GetRecent(int.MaxValue);

            // ── שליפת לוגים לסינון ────────────────────────────────────
            // שינוי: תמיד מתחילים מכל הלוגים ומסננים בשרשרת
            var filteredLogs = _auditLog.GetRecent(int.MaxValue).AsEnumerable();

            // ── סינון לפי סוג אירוע ───────────────────────────────────
            if (!string.IsNullOrWhiteSpace(filterType))
                filteredLogs = filteredLogs
                    .Where(l => l.EventType == filterType);

            // ── סינון לפי שם משתמש ────────────────────────────────────
            if (!string.IsNullOrWhiteSpace(filterUsername))
                filteredLogs = filteredLogs
                    .Where(l => l.Username
                        .Contains(
                            filterUsername,
                            StringComparison.OrdinalIgnoreCase));

            // ── סינון לפי תוכן / פרטים ← חדש ─────────────────────────
            if (!string.IsNullOrWhiteSpace(filterDetails))
                filteredLogs = filteredLogs
                    .Where(l => l.Details != null &&
                                l.Details.Contains(
                                    filterDetails,
                                    StringComparison.OrdinalIgnoreCase));

            // ── סינון לפי תאריך התחלה ──────────────────────────────
            if (!string.IsNullOrWhiteSpace(filterDateFrom) &&
                TryParseDdMmYyyy(filterDateFrom, out var dateFrom))
            {
                filteredLogs = filteredLogs
                    .Where(l => l.Timestamp.Date >= dateFrom.Date);
            }

            // ── סינון לפי תאריך סיום ───────────────────────────────
            if (!string.IsNullOrWhiteSpace(filterDateTo) &&
                TryParseDdMmYyyy(filterDateTo, out var dateTo))
            {
                filteredLogs = filteredLogs
                    .Where(l => l.Timestamp.Date <= dateTo.Date);
            }

            // ── סינון לפי סטטוס ← חדש ────────────────────────────────
            if (!string.IsNullOrWhiteSpace(filterStatus))
            {
                filteredLogs = filterStatus switch
                {
                    "success" => filteredLogs.Where(l => l.Success),
                    "fail"    => filteredLogs.Where(l => !l.Success),
                    _         => filteredLogs
                };
            }

            // ── המר לרשימה לאחר כל הסינונים ──────────────────────────
            var filteredList = filteredLogs.ToList();

            // ── Pagination ─────────────────────────────────────────────
            var totalCount = filteredList.Count;
            var pagedLogs  = filteredList
                .Skip((page - 1) * pageSize)
                .Take(pageSize)
                .ToList();

            // ── ViewBag ────────────────────────────────────────────────
            ViewBag.Logs       = pagedLogs;
            ViewBag.TotalCount = totalCount;
            ViewBag.Page       = page;
            ViewBag.PageSize   = pageSize;
            ViewBag.TotalPages = (int)Math.Ceiling(
                (double)totalCount / pageSize);

            // ── פרמטרי סינון ← הוסף חדשים ────────────────────────────
            ViewBag.FilterType     = filterType;
            ViewBag.FilterUsername = filterUsername;
            ViewBag.FilterDetails  = filterDetails;    // ← חדש
            ViewBag.FilterDateFrom = filterDateFrom;   // ← חדש
            ViewBag.FilterDateTo   = filterDateTo;     // ← חדש
            ViewBag.FilterStatus   = filterStatus;     // ← חדש

            // ── סטטיסטיקות - תמיד מכל הלוגים ─────────────────────────
            ViewBag.StatsLoginOk      = allLogs.Count(l =>
                l.EventType == AuditEventTypes.Login);

            ViewBag.StatsLoginFail    = allLogs.Count(l =>
                l.EventType == AuditEventTypes.LoginFailed);

            ViewBag.StatsRegisters    = allLogs.Count(l =>
                l.EventType == AuditEventTypes.Register);

            ViewBag.StatsAdminActions = allLogs.Count(l =>
                l.EventType is
                    AuditEventTypes.UserApproved       or
                    AuditEventTypes.UserDeleted        or
                    AuditEventTypes.RoleChanged        or
                    AuditEventTypes.PermissionsChanged);

            ViewBag.StatsEmailsSent   = allLogs.Count(l =>
                l.EventType.StartsWith("EMAIL_") && l.Success);

            ViewBag.StatsEmailsFailed = allLogs.Count(l =>
                l.EventType.StartsWith("EMAIL_") && !l.Success);

            ViewBag.StatsTotalAll     = allLogs.Count;

            // ── EventTypes לסינון מהיר ────────────────────────────────
            ViewBag.EventTypes = new[]
            {
                AuditEventTypes.Login,
                AuditEventTypes.LoginFailed,
                AuditEventTypes.Logout,
                AuditEventTypes.Register,
                AuditEventTypes.UserApproved,
                AuditEventTypes.UserDeleted,
                AuditEventTypes.RoleChanged,
                AuditEventTypes.PermissionsChanged,
                AuditEventTypes.MessageCreated,
                AuditEventTypes.MessageEdited,
                AuditEventTypes.MessageDeactivated,
                AuditEventTypes.MessageAcknowledged,
                AuditEventTypes.PasswordChanged,
                AuditEventTypes.PasswordReset,
                AuditEventTypes.PasswordResetRequested,
                AuditEventTypes.EmailSent,
                AuditEventTypes.EmailFailed,
                AuditEventTypes.EmailTempPass,
                AuditEventTypes.EmailReset,
                AuditEventTypes.EmailApproved,
                AuditEventTypes.EmailRejected,
                AuditEventTypes.EmailChangedPass,
                AuditEventTypes.EmailRegister,
                AuditEventTypes.EmailCalendar,
                AuditEventTypes.EmailValidation
            };

            return View();
        }

        // ── API: Get Dashboard Permissions ─────────────────────────────
        [HttpGet]
        [Authorize(Roles = "Admin")]
        [Route("/api/admin/dashboard-permissions/{userId}")]
        public IActionResult GetDashboardPermissions(string userId)
        {
            var user = _userService.GetUserById(userId);
            if (user == null)
                return NotFound(new { message = "משתמש לא נמצא" });

            return Ok(new
            {
                userId              = user.Id,
                username            = user.Username,
                displayName         = user.DisplayName,
                allowedDashboards   = user.AllowedDashboards,
                availableDashboards = AvailableDashboards.All
            });
        }

        // ============================================
        // ADMIN - התחזות למשתמש
        // ============================================

        [HttpPost]
        [Authorize(Roles = "Admin")]
        [ValidateAntiForgeryToken]
        public async Task<IActionResult> ImpersonateUser(string userId)
        {
            // מניעת התחזות מתוך התחזות קיימת
            if (User.HasClaim(c => c.Type == "IsImpersonating"))
                return Forbid();

            var adminId = User.FindFirstValue("UserId");
            var adminUsername = User.FindFirstValue(ClaimTypes.Name);

            var admin = _userService.GetUserById(adminId ?? "");
            var target = _userService.GetUserById(userId);

            if (admin == null || admin.Role != UserRole.Admin)
                return Forbid();

            if (target == null ||
                !target.IsApproved ||
                target.Role == UserRole.Admin)
            {
                TempData["Error"] = "לא ניתן להתחזות למשתמש זה";
                return RedirectToAction("Users");
            }

            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.Name, target.Username),
                new Claim(ClaimTypes.Role, target.Role.ToString()),
                new Claim("UserId", target.Id),
                new Claim("DisplayName", target.DisplayName),

                new Claim("MustChangePassword", "False"),

                // סימון התחזות
                new Claim("IsImpersonating", "true"),

                // זהות האדמין המקורי
                new Claim("OriginalAdminId", admin.Id),
                new Claim("OriginalAdminUsername", admin.Username)
            };

            foreach (var dashboard in target.AllowedDashboards ?? new List<string>())
            {
                claims.Add(new Claim("AllowedDashboard", dashboard));
            }

            var identity = new ClaimsIdentity(
                claims,
                CookieAuthenticationDefaults.AuthenticationScheme
            );

            await HttpContext.SignInAsync(
                CookieAuthenticationDefaults.AuthenticationScheme,
                new ClaimsPrincipal(identity),
                new AuthenticationProperties
                {
                    IsPersistent = false,
                    ExpiresUtc = DateTimeOffset.UtcNow.AddMinutes(30)
                }
            );

            _auditLog.Log(new AuditLogEntry
            {
                EventType = "USER_IMPERSONATION_STARTED",
                Username = target.Username,
                UserId = target.Id,
                PerformedBy = adminUsername ?? admin.Username,
                IpAddress = GetClientIp(),
                Details = $"{admin.Username} התחזה למשתמש {target.Username}",
                Success = true
            });

            if (target.Role == UserRole.Dashboard)
                return RedirectToAction("Index", "Dashboards");

            return RedirectToAction("Index", "Home");
        }


        // ============================================
        // חזרה לחשבון האדמין
        // ============================================
        [HttpPost]
        [Authorize]
        [ValidateAntiForgeryToken]
        public async Task<IActionResult> StopImpersonation()
        {
            if (User.FindFirstValue("IsImpersonating") != "true")
                return Forbid();

            var adminId = User.FindFirstValue("OriginalAdminId");
            var adminUsername = User.FindFirstValue("OriginalAdminUsername");

            var impersonatedUsername = User.FindFirstValue(ClaimTypes.Name);
            var impersonatedUserId = User.FindFirstValue("UserId");

            if (string.IsNullOrWhiteSpace(adminId) ||
                string.IsNullOrWhiteSpace(adminUsername))
            {
                await HttpContext.SignOutAsync(
                    CookieAuthenticationDefaults.AuthenticationScheme);

                return RedirectToAction("Login");
            }

            var admin = _userService.GetUserById(adminId);

            if (admin == null ||
                !admin.IsApproved ||
                admin.Role != UserRole.Admin ||
                !string.Equals(
                    admin.Username,
                    adminUsername,
                    StringComparison.OrdinalIgnoreCase))
            {
                await HttpContext.SignOutAsync(
                    CookieAuthenticationDefaults.AuthenticationScheme);

                return RedirectToAction("Login");
            }

            // ניתוק המשתמש המתחזה
            await HttpContext.SignOutAsync(
                CookieAuthenticationDefaults.AuthenticationScheme);

            // בניית זהות האדמין מחדש
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.Name, admin.Username),
                new Claim(ClaimTypes.Role, admin.Role.ToString()),
                new Claim("UserId", admin.Id),
                new Claim("DisplayName", admin.DisplayName),
                new Claim(
                    "MustChangePassword",
                    admin.MustChangePassword.ToString())
            };

            // שחזור הרשאות האדמין
            foreach (var dashboard in
                    admin.AllowedDashboards ?? new List<string>())
            {
                claims.Add(new Claim("AllowedDashboard", dashboard));
            }

            var identity = new ClaimsIdentity(
                claims,
                CookieAuthenticationDefaults.AuthenticationScheme);

            var principal = new ClaimsPrincipal(identity);

            // התחברות מחודשת כאדמין
            await HttpContext.SignInAsync(
                CookieAuthenticationDefaults.AuthenticationScheme,
                principal,
                new AuthenticationProperties
                {
                    IsPersistent = false,
                    ExpiresUtc = DateTimeOffset.UtcNow.AddHours(8),
                    AllowRefresh = true
                });

            _auditLog.Log(new AuditLogEntry
            {
                EventType = "USER_IMPERSONATION_ENDED",
                Username = impersonatedUsername ?? "",
                UserId = impersonatedUserId ?? "",
                PerformedBy = admin.Username,
                IpAddress = GetClientIp(),
                Details =
                    $"Admin {admin.Username} ended impersonation of " +
                    $"{impersonatedUsername} and restored Admin session",
                Success = true
            });

            TempData["Success"] = "ההתחזות הסתיימה. חזרת לחשבון האדמין.";

            return RedirectToAction("Users", "Auth");
        }

        // ── API: Get Current User Email ────────────────────────────────
        [HttpGet]
        [Authorize]
        public IActionResult GetCurrentUserEmail()
        {
            var userId = User.FindFirstValue("UserId") ?? "";
            var user   = _userService.GetUserById(userId);

            return Json(new
            {
                success = true,
                email   = user?.Email ?? "",
                name    = user?.DisplayName ?? ""
            });
        }

        [HttpGet]
        [Authorize]
        public IActionResult GetCurrentUserRole()
        {
            var role = User.FindFirstValue(ClaimTypes.Role) ?? "user";
            var username = User.FindFirstValue(ClaimTypes.Name) ?? "";
            
            return Ok(new
            {
                success = true,
                role = role,
                username = username,
                isAdmin = role == "Admin"
            });
        }

        // ── API: Me ────────────────────────────────────────────────────
        [HttpGet]
        [Authorize]
        public IActionResult Me()
        {
            var userId = User.FindFirstValue("UserId") ?? "";
            var user = _userService.GetUserById(userId);

            var privilegedUsers = _secrets.PrivilegedUsers
                .Select(u => u.ToLower().Trim())
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            return Ok(new
            {
                username = User.FindFirstValue(ClaimTypes.Name),
                role = User.FindFirstValue(ClaimTypes.Role),
                displayName = user?.DisplayName ?? User.FindFirstValue("DisplayName"),
                userId = userId,
                allowedDashboards = user?.AllowedDashboards ?? new List<string>(),
                privilegedUsers = privilegedUsers
            });
        }

        // ── עזר: המרת תאריך DD/MM/YYYY ל-DateTime ─────────────────────
        private bool TryParseDdMmYyyy(string? input, out DateTime result)
        {
            result = DateTime.MinValue;
            if (string.IsNullOrWhiteSpace(input)) return false;

            // תמיכה בשני פורמטים: dd/MM/yyyy וגם yyyy-MM-dd (מ-input type=date)
            if (DateTime.TryParseExact(
                    input.Trim(), "dd/MM/yyyy",
                    System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.None,
                    out result))
                return true;

            if (DateTime.TryParseExact(
                    input.Trim(), "yyyy-MM-dd",
                    System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.None,
                    out result))
                return true;

            return false;
        }

        // ── API: Get Audit Logs (לייצוא Excel) ────────────────────────
        [HttpGet]
        [Authorize(Roles = "Admin")]
        public IActionResult GetAuditLogs(
            int     page           = 1,
            int     pageSize       = 9999,
            string? filterType     = null,
            string? filterUsername = null,
            string? filterDetails  = null,    // ← חדש
            string? filterDateFrom = null,    // ← חדש
            string? filterDateTo   = null,    // ← חדש
            string? filterStatus   = null)    // ← חדש
        {
            try
            {
                // ── שליפה ─────────────────────────────────────────────────
                var logs = _auditLog.GetAll().AsEnumerable();

                // ── סינונים ───────────────────────────────────────────────
                if (!string.IsNullOrWhiteSpace(filterType))
                    logs = logs.Where(l => l.EventType == filterType);

                if (!string.IsNullOrWhiteSpace(filterUsername))
                    logs = logs.Where(l =>
                        l.Username.Contains(
                            filterUsername,
                            StringComparison.OrdinalIgnoreCase));

                // ── חדש ───────────────────────────────────────────────────
                if (!string.IsNullOrWhiteSpace(filterDetails))
                    logs = logs.Where(l =>
                        l.Details != null &&
                        l.Details.Contains(
                            filterDetails,
                            StringComparison.OrdinalIgnoreCase));

                if (!string.IsNullOrWhiteSpace(filterDateFrom) &&
                    TryParseDdMmYyyy(filterDateFrom, out var dateFrom))
                    logs = logs.Where(l => l.Timestamp.Date >= dateFrom.Date);

                if (!string.IsNullOrWhiteSpace(filterDateTo) &&
                    TryParseDdMmYyyy(filterDateTo, out var dateTo))
                    logs = logs.Where(l => l.Timestamp.Date <= dateTo.Date);

                if (!string.IsNullOrWhiteSpace(filterStatus))
                    logs = filterStatus switch
                    {
                        "success" => logs.Where(l => l.Success),
                        "fail"    => logs.Where(l => !l.Success),
                        _         => logs
                    };
                // ─────────────────────────────────────────────────────────

                var logsList   = logs.ToList();
                var totalCount = logsList.Count;

                var pagedLogs = logsList
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .Select(l => new
                    {
                        timestamp   = l.Timestamp,
                        eventType   = l.EventType,
                        username    = l.Username,
                        performedBy = l.PerformedBy,
                        ipAddress   = l.IpAddress,
                        details     = l.Details,
                        success     = l.Success
                    })
                    .ToList();

                return Json(new
                {
                    success    = true,
                    logs       = pagedLogs,
                    totalCount = totalCount
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "שגיאה בשליפת לוגים לייצוא");
                return Json(new
                {
                    success = false,
                    message = ex.Message
                });
            }
        }

         // ══════════════════════════════════════════════════════════════
        // FORGOT PASSWORD - שלב 1: הכנסת שם משתמש
        // ══════════════════════════════════════════════════════════════

        [HttpGet]
        public IActionResult ForgotPassword()
            => View(new ForgotPasswordViewModel());

        // ── FORGOT PASSWORD POST ──────────────────────────────────────────
        [HttpPost]
        [ValidateAntiForgeryToken]
        public async Task<IActionResult> ForgotPassword(ForgotPasswordViewModel model)
        {
            if (!ModelState.IsValid)
                return View(model);

            var user = _userService.GetUserByUsername(model.Username?.Trim() ?? "");

            // ── משתמש לא קיים ─────────────────────────────────────────────
            if (user == null)
            {
                _logger.LogWarning(
                    "בקשת איפוס סיסמה עבור משתמש לא קיים: {Username}",
                    model.Username);

                // אבטחה: אותה הודעה - לא לחשוף אם משתמש קיים
                model.SuccessMessage =
                    "אם שם המשתמש קיים במערכת, נשלח מייל עם הוראות לאיפוס.";
                return View(model);
            }

            // ── משתמש קיים אבל אין מייל ───────────────────────────────────
            if (string.IsNullOrEmpty(user.Email))
            {
                _logger.LogWarning(
                    "בקשת איפוס סיסמה - למשתמש {Username} אין כתובת מייל מוגדרת",
                    user.Username);

                // אבטחה: אותה הודעה גנרית
                model.SuccessMessage =
                    "אם שם המשתמש קיים במערכת, נשלח מייל עם הוראות לאיפוס.";
                return View(model);
            }

            // ── משתמש קיים + יש מייל → המשך רגיל ────────────────────────
            var resetToken = _resetService.CreateToken(user.Id, user.Username);

            // ── בנה URL לאיפוס ─────────────────────────────────────────
            var resetUrl = Url.Action(
                "ResetPassword", "Auth",
                new { token = resetToken.Token, username = user.Username },
                Request.Scheme)!;

            // ── שלח מייל ──────────────────────────────────────────────
            var (emailSent, emailMsg) = await _emailService
                .SendPasswordResetEmailAsync(
                    user.Email,
                    user.DisplayName,
                    resetToken.Token,
                    resetUrl);

            if (!emailSent)
            {
                _logger.LogError(
                    "שגיאה בשליחת מייל איפוס ל-{Email}: {Msg}",
                    user.Email, emailMsg);
            }

            // ── לוג ───────────────────────────────────────────────────
            _auditLog.Log(new AuditLogEntry
            {
                EventType = AuditEventTypes.PasswordResetRequested,
                Username  = user.Username,
                UserId    = user.Id,
                IpAddress = GetClientIp(),
                Details   = emailSent
                    ? $"בקשת איפוס סיסמה - מייל נשלח ל-{user.Email}"
                    : $"בקשת איפוס סיסמה - שגיאה בשליחת מייל: {emailMsg}",
                Success   = emailSent
            });

            model.SuccessMessage =
                "אם שם המשתמש קיים במערכת, נשלח מייל עם הוראות לאיפוס.";
            return View(model);
        }

        // ══════════════════════════════════════════════════════════════
        // RESET PASSWORD - שלב 2: הכנסת קוד + סיסמה חדשה
        // ══════════════════════════════════════════════════════════════

        [HttpGet]
        public IActionResult ResetPassword(
            string? token    = null,
            string? username = null)
        {
            return View(new ResetPasswordViewModel
            {
                Token    = token    ?? "",
                Username = username ?? ""
            });
        }

        [HttpPost]
        [ValidateAntiForgeryToken]
        public async Task<IActionResult> ResetPassword(
            ResetPasswordViewModel model)
        {
            if (!ModelState.IsValid)
                return View(model);

            // ── אמת טוקן ──────────────────────────────────────────────
            var (valid, resetToken) =
                _resetService.ValidateToken(model.Username, model.Token);

            if (!valid || resetToken == null)
            {
                model.ErrorMessage =
                    "הקוד שגוי או פג תוקף. אנא בקש איפוס סיסמה מחדש.";
                return View(model);
            }

            // ── אפס סיסמה ─────────────────────────────────────────────
            var (success, message) =
                _userService.ResetPassword(resetToken.UserId, model.NewPassword);

            if (!success)
            {
                model.ErrorMessage = message;
                return View(model);
            }

            // ── סמן טוקן כבשימוש ──────────────────────────────────────
            _resetService.MarkTokenAsUsed(resetToken.Id);

            // ── שלח מייל אישור ────────────────────────────────────────
            var user = _userService.GetUserById(resetToken.UserId);
            if (user != null && !string.IsNullOrEmpty(user.Email))
            {
                await _emailService.SendPasswordChangedEmailAsync(
                    user.Email,
                    user.DisplayName,
                    GetClientIp());
            }

            // ── לוג ───────────────────────────────────────────────────
            _auditLog.Log(new AuditLogEntry
            {
                EventType = AuditEventTypes.PasswordReset,
                Username  = model.Username,
                UserId    = resetToken.UserId,
                IpAddress = GetClientIp(),
                Details   = "סיסמה אופסה בהצלחה דרך מייל",
                Success   = true
            });

            model.SuccessMessage =
                "הסיסמה אופסה בהצלחה! ניתן להתחבר עם הסיסמה החדשה.";
            return View(model);
        }

        // ══════════════════════════════════════════════════════════════
        // CHANGE PASSWORD - למשתמש מחובר
        // ══════════════════════════════════════════════════════════════
        // ── ChangePassword - הוסף הגנה: חייב לשנות סיסמה ─────────────
        [HttpGet]
        [Authorize]
        public IActionResult ChangePassword()
        {
            var model = new ChangePasswordViewModel();

            // ── הצג הודעה אם הגיע מ-ForceChange ──────────────────────
            if (TempData["ForceChangePassword"] is string forceMsg)
                model.ForceChangeMessage = forceMsg;

            return View(model);
        }

        [HttpPost]
        [Authorize]
        [ValidateAntiForgeryToken]
        public async Task<IActionResult> ChangePassword(
            ChangePasswordViewModel model)
        {
            if (!ModelState.IsValid)
                return View(model);

            var userId = User.FindFirstValue("UserId") ?? "";

            var (success, message) =
                _userService.ChangePassword(
                    userId,
                    model.CurrentPassword,
                    model.NewPassword);

            if (!success)
            {
                model.ErrorMessage = message;
                return View(model);
            }

            // ── שלח מייל אישור ────────────────────────────────────────
            var user = _userService.GetUserById(userId);
            if (user != null && !string.IsNullOrEmpty(user.Email))
            {
                await _emailService.SendPasswordChangedEmailAsync(
                    user.Email,
                    user.DisplayName,
                    GetClientIp());
            }

            _auditLog.Log(new AuditLogEntry
            {
                EventType = AuditEventTypes.PasswordChanged,
                Username  = User.FindFirstValue(ClaimTypes.Name) ?? "",
                UserId    = userId,
                IpAddress = GetClientIp(),
                Details   = "שינוי סיסמה עצמי" +
                            (model.WasForced ? " (אחרי איפוס Admin)" : ""),
                Success   = true
            });

            // ── אם היה ForceChange - עדכן את ה-Cookie ─────────────────
            // נדרש כדי לעדכן את ה-Claim MustChangePassword ל-false
            if (user != null)
            {
                var claims = new List<Claim>
                {
                    new Claim(ClaimTypes.Name,        user.Username),
                    new Claim(ClaimTypes.Role,        user.Role.ToString()),
                    new Claim("DisplayName",          user.DisplayName),
                    new Claim("UserId",               user.Id),
                    new Claim("MustChangePassword",   "False") // ← עדכון
                };

                if (user.AllowedDashboards?.Any() == true)
                    foreach (var d in user.AllowedDashboards)
                        claims.Add(new Claim("AllowedDashboard", d));

                var identity  = new ClaimsIdentity(
                    claims,
                    CookieAuthenticationDefaults.AuthenticationScheme);
                var principal = new ClaimsPrincipal(identity);

                await HttpContext.SignInAsync(
                    CookieAuthenticationDefaults.AuthenticationScheme,
                    principal,
                    new AuthenticationProperties
                    {
                        IsPersistent = true,
                        ExpiresUtc   = DateTimeOffset.UtcNow.AddHours(8)
                    });
            }

            model.SuccessMessage = "הסיסמה שונתה בהצלחה!";
            return View(model);
        }

        // ══════════════════════════════════════════════════════════════
        // ADMIN - איפוס סיסמה למשתמש ספציפי
        // ══════════════════════════════════════════════════════════════
         // ── AdminResetPassword - הוסף תמיכה בסיסמה זמנית ─────────────
        [HttpPost]
        [Authorize(Roles = "Admin")]
        [ValidateAntiForgeryToken]
        public async Task<IActionResult> AdminResetPassword(
            AdminResetPasswordViewModel model)
        {
            if (!ModelState.IsValid)
            {
                TempData["Error"] = "נתונים לא תקינים";
                return RedirectToAction("Users");
            }

            var targetUser = _userService.GetUserById(model.UserId);

            // ← שינוי: isTemporary = true כדי לאלץ שינוי סיסמה
            var (success, message) =
                _userService.ResetPassword(
                    model.UserId,
                    model.NewPassword,
                    isTemporary: true);

            // ── בנה URL לאיפוס ─────────────────────────────────────────
            var loginUrl = Url.Action(
                "Login", "Auth",
                null,
                Request.Scheme)!;

            if (success &&
                targetUser != null &&
                !string.IsNullOrEmpty(targetUser.Email))
            {
                // ← שלח מייל שמודיע שהסיסמה אופסה וצריך לשנות
                await _emailService.SendTemporaryPasswordEmailAsync(
                    targetUser.Email,
                    targetUser.DisplayName,
                    model.NewPassword,loginUrl);  // ← שלח את הסיסמה הזמנית במייל
            }

            _auditLog.Log(new AuditLogEntry
            {
                EventType   = AuditEventTypes.PasswordReset,
                Username    = targetUser?.Username ?? model.UserId,
                UserId      = model.UserId,
                PerformedBy = User.FindFirstValue(ClaimTypes.Name) ?? "Admin",
                IpAddress   = GetClientIp(),
                Details     = success
                    ? "סיסמה זמנית הוגדרה על ידי Admin - נדרש שינוי בכניסה"
                    : $"איפוס סיסמה נכשל: {message}",
                Success     = success
            });

            if (success)
                TempData["Success"] =
                    "הסיסמה הזמנית הוגדרה. המשתמש יידרש לשנות אותה בכניסה הבאה.";
            else
                TempData["Error"] = message;

            return RedirectToAction("Users");
        }

        [HttpPost]
        [Authorize(Roles = "Admin")]
        [ValidateAntiForgeryToken]
        public IActionResult UpdateUserEmail(string UserId, string Email)
        {
            var user = _userService.GetUserById(UserId);

            if (user == null)
            {
                TempData["Error"] = "משתמש לא נמצא";
                return RedirectToAction("Users");
            }

            var oldEmail = user.Email;

            user.Email = string.IsNullOrWhiteSpace(Email)
                ? null
                : Email.Trim();

            _userService.Update(user);

            _auditLog.Log(new AuditLogEntry
            {
                EventType   = "EmailUpdated",
                Username    = user.Username,
                UserId      = user.Id,
                PerformedBy = User.FindFirstValue(ClaimTypes.Name) ?? "Admin",
                IpAddress   = GetClientIp(),
                Details     = $"Email changed: {oldEmail ?? "none"} -> {user.Email ?? "none"}",
                Success     = true
            });

            TempData["Success"] =
                string.IsNullOrWhiteSpace(user.Email)
                    ? "המייל הוסר בהצלחה"
                    : $"המייל עודכן ל־{user.Email}";

            return RedirectToAction("Users");
        }

        // ── Access Denied ──────────────────────────────────────────────
        [HttpGet]
        public IActionResult AccessDenied() => View();

        // ── Edit User ──────────────────────────────────────────────
        [HttpPost]
        [ValidateAntiForgeryToken]
        [Authorize(Roles = "Admin")]
        public IActionResult EditUser(EditUserViewModel model)
        {
            if (!ModelState.IsValid)
            {
                var errors = ModelState.Values
                    .SelectMany(v => v.Errors)
                    .Select(e => e.ErrorMessage)
                    .FirstOrDefault();

                TempData["Error"] = errors ?? "נתונים לא תקינים";
                return RedirectToAction("Users");
            }

            // ── קרא לשירות ────────────────────────────────────────
            var (success, message) = _userService.EditUser(
                model.UserId,
                model.DisplayName,
                model.Username,
                model.Email);

            if (!success)
            {
                TempData["Error"] = message;
                return RedirectToAction("Users");
            }

            // ── לוג ───────────────────────────────────────────────
            var user = _userService.GetUserById(model.UserId);

            _auditLog.Log(new AuditLogEntry
            {
                EventType   = "USER_EDITED",
                Username    = user?.Username ?? model.Username,
                UserId      = model.UserId,
                PerformedBy = User.FindFirstValue(ClaimTypes.Name) ?? "Admin",
                IpAddress   = GetClientIp(),
                Details     = message,
                Success     = true
            });

            TempData["Success"] = message == "ללא שינויים"
                ? "לא בוצעו שינויים"
                : $"פרטי המשתמש עודכנו: {message}";

            return RedirectToAction("Users");
        }
    }
}

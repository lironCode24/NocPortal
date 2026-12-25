// file: Middleware/SsoHeaderMiddleware.cs
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using NocPortal.Services;
using NocPortal.Models;
using System.Security.Claims;

namespace NocPortal.Middleware
{
    public class SsoHeaderMiddleware
    {
        private readonly RequestDelegate              _next;
        private readonly ILogger<SsoHeaderMiddleware> _logger;

        public SsoHeaderMiddleware(
            RequestDelegate               next,
            ILogger<SsoHeaderMiddleware>  logger)
        {
            _next   = next;
            _logger = logger;
        }

        public async Task InvokeAsync(
            HttpContext     context,
            UserService     userService,
            AuditLogService auditLog)
        {
            // ── רק אם המשתמש עדיין לא מחובר ──────────────────────────
            if (context.User.Identity?.IsAuthenticated != true)
            {
                // ── קרא את ה-header ────────────────────────────────────
                var uid = context.Request.Headers["uid"]
                            .FirstOrDefault()
                            ?.Trim();

                if (!string.IsNullOrEmpty(uid))
                {
                    // ── חפש משתמש קיים ────────────────────────────────
                    var user = userService.GetUserByUsername(uid)
                            ?? userService.GetUserById(uid);

                    // ══════════════════════════════════════════════════
                    // ← שינוי מרכזי: אם לא נמצא - צור אוטומטית
                    // ══════════════════════════════════════════════════
                    if (user == null)
                    {
                        _logger.LogInformation(
                            "SSO: משתמש {Uid} לא נמצא - " +
                            "נוצר אוטומטית עם Role=Dashboard", uid);

                        var (created, msg) =
                            userService.CreateSsoUser(uid);

                        if (created)
                        {
                            // שלוף שוב אחרי היצירה
                            user = userService.GetUserByUsername(uid);
                        }
                        else
                        {
                            _logger.LogError(
                                "SSO: יצירת משתמש {Uid} נכשלה: {Msg}",
                                uid, msg);
                        }
                    }

                    // ── כעת user קיים (חדש או ישן) ────────────────────
                    if (user != null && user.IsApproved)
                    {
                        _logger.LogInformation(
                            "SSO Header Login: {Username} from {IP}",
                            user.Username,
                            context.Connection.RemoteIpAddress);

                        // ── בנה Claims ─────────────────────────────────
                        var claims = new List<Claim>
                        {
                            new Claim(ClaimTypes.Name,
                                      user.Username),
                            new Claim(ClaimTypes.Role,
                                      user.Role.ToString()),
                            new Claim("DisplayName",
                                      user.DisplayName),
                            new Claim("UserId",
                                      user.Id),
                            new Claim("MustChangePassword",
                                      user.MustChangePassword
                                          .ToString()),
                            new Claim("SsoLogin", "true")
                        };

                        if (user.AllowedDashboards?.Any() == true)
                            foreach (var d in user.AllowedDashboards)
                                claims.Add(
                                    new Claim("AllowedDashboard", d));

                        var identity = new ClaimsIdentity(
                            claims,
                            CookieAuthenticationDefaults
                                .AuthenticationScheme);

                        var principal = new ClaimsPrincipal(identity);

                        // ── כתוב Cookie ────────────────────────────────
                        await context.SignInAsync(
                            CookieAuthenticationDefaults
                                .AuthenticationScheme,
                            principal,
                            new AuthenticationProperties
                            {
                                IsPersistent = true,
                                ExpiresUtc   =
                                    DateTimeOffset.UtcNow.AddHours(8)
                            });

                        // ── לוג הצלחה ──────────────────────────────────
                        auditLog.Log(new AuditLogEntry
                        {
                            EventType = AuditEventTypes.Login,
                            Username  = user.Username,
                            UserId    = user.Id,
                            IpAddress =
                                context.Connection.RemoteIpAddress
                                    ?.ToString() ?? "unknown",
                            Details   =
                                $"כניסה דרך SSO Header (uid) " +
                                $"| Role: {user.Role}",
                            Success   = true
                        });

                        // ── עדכן את context.User מיידית ────────────────
                        context.User = principal;
                    }
                    else if (user == null)
                    {
                        // ── כישלון מוחלט - לא הצליח ליצור ────────────
                        _logger.LogError(
                            "SSO: כישלון מוחלט עבור uid={Uid}", uid);

                        auditLog.Log(new AuditLogEntry
                        {
                            EventType = AuditEventTypes.LoginFailed,
                            Username  = uid,
                            UserId    = "",
                            IpAddress =
                                context.Connection.RemoteIpAddress
                                    ?.ToString() ?? "unknown",
                            Details   =
                                "SSO נכשל - לא ניתן ליצור משתמש",
                            Success   = false
                        });
                    }
                }
            }

            await _next(context);
        }
    }

    // ── Extension Method ───────────────────────────────────────────────
    public static class SsoHeaderMiddlewareExtensions
    {
        public static IApplicationBuilder UseSsoHeaderAuth(
            this IApplicationBuilder app)
                => app.UseMiddleware<SsoHeaderMiddleware>();
    }
}

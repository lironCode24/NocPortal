using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.FileProviders;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.HttpOverrides;
using NocPortal.Services;
using NocPortal.Middleware;
using System.Security.Claims;

namespace MyWebApp
{
    public class Startup
    {
        public Startup(IConfiguration configuration, IWebHostEnvironment env)
        {
            Configuration = configuration;
            PortalPaths.Initialize(env);
        }

        public IConfiguration Configuration { get; }

        public void ConfigureServices(IServiceCollection services)
        {
            services.Configure<CookiePolicyOptions>(options =>
            {
                options.CheckConsentNeeded = context => false;
                options.MinimumSameSitePolicy = SameSiteMode.None;
            });

            services.AddControllersWithViews();
            services.AddHttpClient();

            // Azure terminates HTTPS and forwards HTTP. Trust the proxy headers
            // so redirects and the auth cookie see the original https scheme.
            services.Configure<ForwardedHeadersOptions>(options =>
            {
                options.ForwardedHeaders =
                    ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
                options.KnownNetworks.Clear();
                options.KnownProxies.Clear();
            });

            services.AddScoped<SuiteConfigController>();

            // ── Authentication ───────────────────────────────────────
            services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
                .AddCookie(options =>
                {
                    options.LoginPath        = "/Auth/Login";
                    options.LogoutPath       = "/Auth/Logout";
                    options.AccessDeniedPath = "/Auth/AccessDenied";
                    options.ExpireTimeSpan   = System.TimeSpan.FromHours(8);
                    options.SlidingExpiration = true;
                    options.Cookie.Name      = "NocPortal.Auth";
                    options.Cookie.HttpOnly  = true;
                    options.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;

                    options.Events = new CookieAuthenticationEvents
                    {
                        OnValidatePrincipal = async context =>
                        {
                            var userId = context.Principal?.FindFirstValue("UserId");
                            if (string.IsNullOrEmpty(userId))
                                return;

                            var userService = context.HttpContext.RequestServices
                                .GetRequiredService<UserService>();
                            var user = userService.GetUserById(userId);

                            if (user == null)
                            {
                                context.RejectPrincipal();
                                await context.HttpContext.SignOutAsync(
                                    CookieAuthenticationDefaults.AuthenticationScheme);
                            }
                        }
                    };
                });

            // ── Authorization + Policies ─────────────────────────────
            services.AddAuthorization(options =>
            {
                options.AddPolicy("NocOnly", policy =>
                    policy.RequireRole("NOC", "Admin"));

                options.AddPolicy("DashboardAccess", policy =>
                    policy.RequireRole("NOC", "DASHBOARD", "Admin"));
            });

            // ── App services ────────────────────────────────────────
            services.AddSingleton<UserService>();
            services.AddSingleton<SystemMessageService>();
            services.AddSingleton<AuditLogService>();
            services.AddSingleton<EmailService>();
            services.AddSingleton<PasswordResetService>();
            services.AddSingleton<SecretsService>();
            services.AddSingleton<RoomLayoutService>();
            services.AddSingleton<PublicDashboardService>();
            services.AddHostedService<ValidationReminderService>();
            services.AddHostedService<NutanixSyncService>();
        }

        public void Configure(IApplicationBuilder app, IWebHostEnvironment env)
        {
            if (env.IsDevelopment())
            {
                app.UseDeveloperExceptionPage();
            }
            else
            {
                app.UseExceptionHandler("/Home/Error");
                app.UseHsts();
            }

            app.UseForwardedHeaders();
            app.UseHttpsRedirection();
            app.UseStaticFiles();

            app.UseCookiePolicy();
            app.UseRouting();

            if (!env.IsDevelopment())
            {
                app.UseMiddleware<BrowserCheckMiddleware>();
            }

            app.UseAuthentication();
            app.UseSsoHeaderAuth();
            app.UseAuthorization();

            app.UseEndpoints(endpoints =>
            {
                endpoints.MapControllerRoute(
                    name: "landing",
                    pattern: "",
                    defaults: new { controller = "Home", action = "Landing" },
                    constraints: new { controller = "Home", action = "Landing" });

                endpoints.MapControllerRoute(
                    name: "home",
                    pattern: "Home",
                    defaults: new { controller = "Home", action = "Index" },
                    constraints: new { controller = "Home", action = "Index" });

                endpoints.MapControllerRoute(
                    name: "dashboards",
                    pattern: "Dashboards",
                    defaults: new { controller = "Dashboards", action = "Index" },
                    constraints: new { controller = "Dashboards", action = "Index" });

                endpoints.MapControllerRoute(
                    name: "systemValidate",
                    pattern: "SystemsCatalog/Validate/{id}",
                    defaults: new { controller = "SystemsCatalog", action = "Validate" });

                endpoints.MapControllerRoute(
                    name: "systemsCatalog",
                    pattern: "SystemsCatalog",
                    defaults: new { controller = "SystemsCatalog", action = "Index" },
                    constraints: new { controller = "SystemsCatalog", action = "Index" });

                endpoints.MapControllerRoute(
                    name: "features",
                    pattern: "features",
                    defaults: new { controller = "Features", action = "Index" },
                    constraints: new { controller = "Features", action = "Index" });

                endpoints.MapControllerRoute(
                    name: "default",
                    pattern: "{controller=Auth}/{action=Login}/{id?}");
            });

            app.ApplicationServices.GetRequiredService<UserService>();
        }
    }
}

// file: Middleware/BrowserCheckMiddleware.cs

namespace NocPortal.Middleware
{
    public class BrowserCheckMiddleware
    {
        private readonly RequestDelegate _next;

        private static readonly string[] _excludedPaths = new[]
        {
            "/auth/browserrequired",   // ← חייב להיות כאן!
            "/auth/logout",
            "/css/",
            "/js/",
            "/lib/",
            "/fonts/",
            "/fontawesome/",
            "/images/",
            "/favicon",
            "/features",
            "/home/landing",
            "/home/contact",
        };

        public BrowserCheckMiddleware(RequestDelegate next)
        {
            _next = next;
        }

        public async Task InvokeAsync(HttpContext context)
        {
            var path = context.Request.Path.Value?.ToLowerInvariant() ?? "";

            // ── דלג על נתיבים מוחרגים ────────────────────────────
            bool isExcluded = _excludedPaths.Any(excluded =>
                path.StartsWith(excluded,
                    StringComparison.OrdinalIgnoreCase))
                || IsMobileDashboardRequest(context, path);

            if (!isExcluded)
            {
                var userAgent = context.Request.Headers["User-Agent"]
                    .ToString();

                bool isChrome = IsChrome(userAgent);

                if (!isChrome)
                {
                    // ── כתוב את ה-HTML ישירות — ללא Redirect ────────
                    context.Response.StatusCode  = 200;
                    context.Response.ContentType = "text/html; charset=utf-8";

                    await context.Response.WriteAsync(
                        GetBrowserRequiredHtml());
                    return;
                }
            }

            await _next(context);
        }

        private static bool IsMobileDashboardRequest(
            HttpContext context,
            string path)
        {
            if (!HttpMethods.IsGet(context.Request.Method))
                return false;

            if (path == "/mobile" || path.StartsWith("/mobile/",
                StringComparison.OrdinalIgnoreCase))
                return true;

            return path == "/alerts/getalerts"
                || path == "/servers/getservers"
                || path == "/changes/getchanges"
                || path == "/phonedirectory/getphonedirectory";
        }

        private static bool IsChrome(string userAgent)
        {
            if (string.IsNullOrWhiteSpace(userAgent))
                return false;

            bool hasChrome = userAgent.Contains("Chrome/");
            bool isEdge    = userAgent.Contains("Edg/");
            bool isOpera   = userAgent.Contains("OPR/") ||
                             userAgent.Contains("Opera/");

            return hasChrome && !isEdge && !isOpera;
        }

        // ── HTML מוטמע ישירות ב-Middleware ───────────────────────
        private static string GetBrowserRequiredHtml() => """
            <!DOCTYPE html>
            <html lang="he" dir="rtl">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>נדרש דפדפן Chrome</title>
                <link rel="icon" type="image/x-icon"
                      href="https://www.menoramivt.co.il/customers-homepage/static/img/favicon.ico">
                <style>
                    * { margin: 0; padding: 0; box-sizing: border-box; }

                    html,
                    body {
                        width: 100%;
                        height: 100%;
                    }

                    body {
                        background: #667eea;
                        background: #667eea;
                        font-family: Arial, sans-serif;
                        direction: rtl;
                        text-align: center;
                        padding: 40px 20px;
                    }

                    .container {
                        background: #ffffff;
                        max-width: 520px;
                        margin: 30px auto;
                        padding: 40px 30px;
                        border: 1px solid #dcdcdc;
                        border-radius: 12px;
                        box-shadow: 0 3px 12px rgba(0,0,0,.15);
                    }

                    .logo {
                        display: block;
                        height: 55px;
                        margin: 0 auto 25px auto;
                    }



                    .chrome-icon {
                        width: 145px;
                        height: 80px;
                        display: block;
                        margin: 0 auto 25px auto;
                        border: none;
                    }

                    h1 {
                        color: #2d3748;
                        font-size: 28px;
                        margin-bottom: 15px;
                    }

                    .subtitle {
                        color: #555;
                        line-height: 1.7;
                        margin-bottom: 25px;
                    }

                    .warning-box {
                        background: #fff5f5;
                        border: 1px solid #e57373;
                        color: #c62828;
                        padding: 15px;
                        border-radius: 6px;
                        margin-bottom: 25px;
                    }

                    .steps {
                        background: #f5f6f8;
                        padding: 20px;
                        border-radius: 8px;
                        text-align: right;
                        margin-bottom: 25px;
                    }

                    .steps-title {
                        font-weight: bold;
                        margin-bottom: 15px;
                        color: #333;
                    }

                    .step {
                        margin-bottom: 15px;
                        overflow: hidden;
                    }

                    .step:last-child {
                        margin-bottom: 0;
                    }

                    .step-num {
                        float: right;
                        width: 28px;
                        height: 28px;
                        line-height: 28px;
                        text-align: center;
                        border-radius: 50%;
                        color: white;
                        background: #667eea;
                        font-size: 13px;
                        font-weight: bold;
                        margin-left: 10px;
                    }

                    .step-text {
                        line-height: 28px;
                        color: #444;
                    }

                    .download-btn {
                        display: inline-block;
                        background: #4285f4;
                        color: white;
                        text-decoration: none;
                        padding: 12px 28px;
                        border-radius: 5px;
                        font-weight: bold;
                    }

                    .footer {
                        margin-top: 20px;
                        padding-top: 15px;
                        border-top: 1px solid #e5e5e5;
                        color: #777;
                        font-size: 12px;
                    }

                    @media screen and (max-width: 480px) {

                        .container {
                            padding: 25px 15px;
                        }

                        h1 {
                            font-size: 22px;
                        }

                        .step-num {
                            float: none;
                            display: inline-block;
                            margin-bottom: 8px;
                        }

                        .step-text {
                            display: block;
                            line-height: 1.5;
                        }
                    }

                </style>
            </head>
            <body>
                <div class="container">

                    <img class="logo"
                         src="https://cdn.menoramivt.co.il/public/images/20260113/3ggtc2mkccjb39-menora-logo-ido.png"
                         alt="מנורה מבטחים">

                    <img
                        class="chrome-icon"
                        src="/images/Chrome-logo.png"
                        alt="Google Chrome">


                    <h1>נדרש דפדפן Chrome</h1>

                    <p class="subtitle">
                        פורטל NOC תומך בדפדפן
                        <strong>Google Chrome</strong> בלבד.<br>
                        אנא פתח את הפורטל מתוך Chrome.
                    </p>

                    <div class="warning-box">
                        ⚠️ הדפדפן הנוכחי שלך אינו נתמך
                    </div>

                    <div class="steps">
                        <div class="steps-title">כיצד להמשיך:</div>

                            <div class="step">
                                <span class="step-num">1</span>
                                <div class="step-text">
                                    פתח את דפדפן <strong>Google Chrome</strong>
                                </div>
                            </div>

                            <div class="step">
                                <span class="step-num">2</span>
                                <div class="step-text">
                                    העתק את כתובת הפורטל
                                    <strong>https://nocportal.menora.co.il</strong>
                                </div>
                            </div>

                            <div class="step">
                                <span class="step-num">3</span>
                                <div class="step-text">
                                    הדבק בשורת הכתובת של Chrome והקש Enter
                                </div>
                            </div>
                    </div>

                    <div class="footer">
                        NOC Portal - פורטל חדר מחשב
                    </div>

                </div>
            </body>
            </html>
            """;
    }
}

using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

[AllowAnonymous]
public class MobileController : Controller
{
    [HttpGet]
    public IActionResult Alerts()
    {
        return View();
    }
}

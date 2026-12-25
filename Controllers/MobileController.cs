using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

[AllowAnonymous]
public class MobileController : Controller
{
    [HttpGet("/Mobile")]
    public IActionResult Index()
    {
        return RedirectToAction(nameof(Alerts));
    }

    [HttpGet]
    public IActionResult Alerts()
    {
        return View();
    }
}

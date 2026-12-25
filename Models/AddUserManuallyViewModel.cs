using System.ComponentModel.DataAnnotations;

namespace NocPortal.Models
{
    public class AddUserManuallyViewModel
    {
        [Required(ErrorMessage = "שם תצוגה הוא שדה חובה")]
        [StringLength(50, MinimumLength = 2)]
        public string? DisplayName { get; set; }

        [Required(ErrorMessage = "שם משתמש הוא שדה חובה")]
        [RegularExpression(@"^[a-zA-Z0-9._-]+$",
            ErrorMessage = "שם משתמש יכול להכיל רק אותיות באנגלית, מספרים ו- . _ -")]
        [StringLength(30, MinimumLength = 2)]
        public string? Username { get; set; }

        [EmailAddress(ErrorMessage = "כתובת מייל לא תקינה")]
        public string? Email { get; set; }

        public string? Role { get; set; } = "Dashboard";
    }
}

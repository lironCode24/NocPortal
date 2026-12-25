using System.Text.Json;
using NocPortal.Models;

namespace NocPortal.Services
{
    public static class RoomLayoutLogic
    {
        public const int LegacyRackUSize = 42;
        public const int DefaultRacksPerRow = 4;
        public const int MaxRows = 40;
        public const int MaxRacksPerRow = 30;

        public static readonly HashSet<int> AllowedUSizes = new() { 42, 48, 52 };

        public static void Normalize(RoomLayoutDocument doc)
        {
            doc.Rooms ??= new List<RoomLayout>();
            foreach (var room in doc.Rooms)
            {
                room.Rows ??= new List<RoomRow>();
                room.SiteName ??= string.Empty;
                room.Orientation = string.IsNullOrWhiteSpace(room.Orientation)
                    ? "portrait"
                    : room.Orientation.Trim().ToLowerInvariant();
                if (!AllowedUSizes.Contains(room.DefaultUSize))
                    room.DefaultUSize = LegacyRackUSize;
                if (room.RacksPerRow <= 0)
                    room.RacksPerRow = DefaultRacksPerRow;

                foreach (var row in room.Rows)
                {
                    row.Racks ??= new List<RoomRack>();
                    if (string.IsNullOrEmpty(row.RoomId))
                        row.RoomId = room.Id;
                    if (row.RacksPerRow <= 0)
                        row.RacksPerRow = room.RacksPerRow;
                    foreach (var rack in row.Racks)
                    {
                        if (string.IsNullOrEmpty(rack.RowId))
                            rack.RowId = row.Id;
                        if (!AllowedUSizes.Contains(rack.USize))
                            rack.USize = LegacyRackUSize;
                        if (string.IsNullOrEmpty(rack.Label) ||
                            rack.Label == $"R{row.Index}-{rack.PositionIndex}")
                            rack.Label = RackLabel(row.Index, rack.PositionIndex);
                    }
                }
            }
        }

        public static RoomLayoutResult Create(
            RoomLayoutDocument doc,
            string? siteName,
            string? orientation,
            int rowCount,
            int defaultUSize,
            int racksPerRow)
        {
            var error = Validate(siteName, orientation, rowCount, defaultUSize, racksPerRow);
            if (error != null)
                return Fail(error);

            var room = new RoomLayout
            {
                Id = NewId(),
                SiteName = siteName!.Trim(),
                Orientation = orientation!.Trim().ToLowerInvariant(),
                DefaultUSize = defaultUSize,
                RacksPerRow = racksPerRow
            };

            for (var index = 1; index <= rowCount; index++)
                room.Rows.Add(CreateRow(room, index, racksPerRow, defaultUSize));

            doc.Rooms.Add(room);
            return Ok(room);
        }

        public static RoomLayoutResult Update(
            RoomLayoutDocument doc,
            string? roomId,
            string? siteName,
            string? orientation,
            int rowCount,
            int defaultUSize,
            int racksPerRow,
            bool confirmDestructive,
            Dictionary<string, int>? rowRacksOverride = null)
        {
            var room = doc.Rooms.FirstOrDefault(r => r.Id == roomId);
            if (room == null)
                return Fail("החדר לא נמצא");

            var error = Validate(siteName, orientation, rowCount, defaultUSize, racksPerRow);
            if (error != null)
                return Fail(error);

            var orderedRows = room.Rows.OrderBy(r => r.Index).ToList();
            var warnings = new List<string>();

            if (rowCount < orderedRows.Count)
            {
                var dropped = orderedRows.Skip(rowCount).ToList();
                var droppedRacks = dropped.Sum(r => r.Racks.Count);
                warnings.Add(
                    $"הפחתת השורות מ-{orderedRows.Count} ל-{rowCount} תמחק " +
                    $"{dropped.Count} שורות ו-{droppedRacks} ארונות בסוף החדר. " +
                    "שורות קיימות יישמרו.");
            }

            foreach (var row in orderedRows.Take(rowCount))
            {
                int targetCount = racksPerRow;
                if (rowRacksOverride != null &&
                    rowRacksOverride.TryGetValue(row.Id, out int overrideCount) &&
                    overrideCount > 0 && overrideCount <= MaxRacksPerRow)
                {
                    targetCount = overrideCount;
                }
                var extra = row.Racks.Count - targetCount;
                if (extra > 0)
                {
                    warnings.Add(
                        $"שורה {row.Index}: קיצור השורה ימחק {extra} ארונות מהקצה. " +
                        "הארונות שבתחילת השורה יישמרו.");
                }
            }

            if (defaultUSize < room.DefaultUSize)
            {
                var affected = room.Rows
                    .SelectMany(r => r.Racks)
                    .Count(rk => rk.USize == room.DefaultUSize);
                if (affected > 0)
                {
                    warnings.Add(
                        $"הקטנת גודל הארון מ-{room.DefaultUSize}U ל-{defaultUSize}U " +
                        $"תעדכן {affected} ארונות בגודל הסטנדרטי. " +
                        "ארונות שגודלם הוגדר בנפרד לא ישתנו.");
                }
            }

            if (warnings.Count > 0 && !confirmDestructive)
            {
                return new RoomLayoutResult
                {
                    Success = false,
                    RequiresConfirmation = true,
                    Warning = string.Join(" ", warnings.Distinct()),
                    Room = room
                };
            }

            var previousDefault = room.DefaultUSize;
            room.SiteName = siteName!.Trim();
            room.Orientation = orientation!.Trim().ToLowerInvariant();
            room.RacksPerRow = racksPerRow;

            if (defaultUSize != previousDefault)
            {
                foreach (var rack in room.Rows.SelectMany(r => r.Racks))
                {
                    if (rack.USize == previousDefault)
                        rack.USize = defaultUSize;
                }
                room.DefaultUSize = defaultUSize;
            }

            var kept = orderedRows.Take(rowCount).ToList();
            foreach (var row in kept)
            {
                // בדוק אם יש override לשורה זו
                int targetCount = racksPerRow;
                if (rowRacksOverride != null && 
                    rowRacksOverride.TryGetValue(row.Id, out int overrideCount) &&
                    overrideCount > 0 && overrideCount <= MaxRacksPerRow)
                {
                    targetCount = overrideCount;
                }
                FitRowLength(row, targetCount, room.DefaultUSize);
                row.RacksPerRow = targetCount;  // ← שמור את המספר בשורה
            }


            var nextIndex = kept.Count == 0 ? 1 : kept.Max(r => r.Index) + 1;
            while (kept.Count < rowCount)
            {
                kept.Add(CreateRow(room, nextIndex, racksPerRow, room.DefaultUSize));
                nextIndex++;
            }

            room.Rows = kept;
            return Ok(room);
        }

        // ✅ סטטית בלבד - רק לוגיקה
        public static RoomLayoutResult Delete(RoomLayoutDocument doc, string? roomId)
        {
            var room = doc.Rooms.FirstOrDefault(r => r.Id == roomId);
            if (room == null)
                return Fail("החדר לא נמצא");

            doc.Rooms.Remove(room);
            return new RoomLayoutResult { Success = true };
        }

        // ❌ אין כאן DeleteRoom - הועברה ל-RoomLayoutService

        public static RoomLayoutResult AddRackToRow(
            RoomLayoutDocument doc, string? rowId, int uSize)
        {
            if (!AllowedUSizes.Contains(uSize))
                return Fail("גודל ארון חייב להיות 42U, 48U או 52U");

            var row = doc.Rooms.SelectMany(r => r.Rows)
                .FirstOrDefault(r => r.Id == rowId);
            if (row == null)
                return Fail("השורה לא נמצאה");

            if (row.Racks.Count >= MaxRacksPerRow)
                return Fail($"לא ניתן להוסיף יותר מ-{MaxRacksPerRow} ארונות בשורה");

            var position = row.Racks.Count == 0
                ? 1
                : row.Racks.Max(r => r.PositionIndex) + 1;

            var rack = new RoomRack
            {
                Id = NewId(),
                RowId = row.Id,
                PositionIndex = position,
                USize = uSize,
                Label = RackLabel(row.Index, position)
            };
            row.Racks.Add(rack);

            var room = doc.Rooms.First(r => r.Rows.Any(x => x.Id == row.Id));
            return Ok(room);
        }

        public static RoomLayoutResult UpdateRackUSize(
            RoomLayoutDocument doc, string? rackId, int uSize)
        {
            if (!AllowedUSizes.Contains(uSize))
                return Fail("גודל ארון חייב להיות 42U, 48U או 52U");

            RoomRack? rack = null;
            RoomLayout? owner = null;
            foreach (var room in doc.Rooms)
            {
                rack = room.Rows.SelectMany(r => r.Racks)
                    .FirstOrDefault(rk => rk.Id == rackId);
                if (rack != null) { owner = room; break; }
            }

            if (rack == null || owner == null)
                return Fail("הארון לא נמצא");

            rack.USize = uSize;
            return Ok(owner);
        }

        public static int GetUSize(RoomLayoutDocument doc, string? rackId)
        {
            if (string.IsNullOrEmpty(rackId))
                return LegacyRackUSize;

            foreach (var room in doc.Rooms)
            {
                var rack = room.Rows.SelectMany(r => r.Racks)
                    .FirstOrDefault(rk => rk.Id == rackId);
                if (rack != null)
                    return rack.USize;
            }

            return LegacyRackUSize;
        }

        // ✅ סטטית בלבד
        public static void FitRowLength(RoomRow row, int racksPerRow, int uSize)
        {
            var ordered = row.Racks.OrderBy(r => r.PositionIndex).ToList();
            if (ordered.Count > racksPerRow)
                ordered = ordered.Take(racksPerRow).ToList();

            var next = ordered.Count == 0
                ? 1
                : ordered.Max(r => r.PositionIndex) + 1;

            while (ordered.Count < racksPerRow)
            {
                ordered.Add(new RoomRack
                {
                    Id = NewId(),
                    RowId = row.Id,
                    PositionIndex = next,
                    USize = uSize,
                    Label = RackLabel(row.Index, next)
                });
                next++;
            }

            row.Racks = ordered;
        }

        // ✅ סטטית בלבד - רק לוגיקה
        public static RoomLayoutResult UpdateRowRacksPerRow(
            RoomLayoutDocument doc, string? rowId, int racksPerRow)
        {
            if (racksPerRow <= 0 || racksPerRow > MaxRacksPerRow)
                return Fail($"מספר ארונות בשורה חייב להיות בין 1 ל-{MaxRacksPerRow}");

            RoomRow? row = null;
            RoomLayout? owner = null;
            foreach (var room in doc.Rooms)
            {
                row = room.Rows.FirstOrDefault(r => r.Id == rowId);
                if (row != null) { owner = room; break; }
            }

            if (row == null || owner == null)
                return Fail("השורה לא נמצאה");

            FitRowLength(row, racksPerRow, owner.DefaultUSize);
            row.RacksPerRow = racksPerRow;
            return Ok(owner);
        }

        // ❌ אין כאן UpdateRowRacksPerRow(request) - הועברה ל-RoomLayoutService

        private static RoomRow CreateRow(
            RoomLayout room, int index, int racksPerRow, int uSize)
        {
            var row = new RoomRow
            {
                Id = NewId(),
                RoomId = room.Id,
                Index = index,
                RacksPerRow = racksPerRow
            };

            for (var position = 1; position <= racksPerRow; position++)
            {
                row.Racks.Add(new RoomRack
                {
                    Id = NewId(),
                    RowId = row.Id,
                    PositionIndex = position,
                    USize = uSize,
                    Label = RackLabel(index, position)
                });
            }

            return row;
        }

        private static string? Validate(
            string? siteName,
            string? orientation,
            int rowCount,
            int defaultUSize,
            int racksPerRow)
        {
            if (string.IsNullOrWhiteSpace(siteName))
                return "יש להזין שם אתר";
            if (siteName.Trim().Length > 80)
                return "שם האתר ארוך מדי";
            if (string.IsNullOrWhiteSpace(orientation) ||
                (orientation.Trim().ToLowerInvariant() != "portrait" &&
                 orientation.Trim().ToLowerInvariant() != "landscape"))
                return "יש לבחור כיוון חדר: לאורך או לרוחב";
            if (rowCount <= 0)
                return "מספר השורות חייב להיות גדול מ-0";
            if (rowCount > MaxRows)
                return $"מספר השורות לא יכול לעלות על {MaxRows}";
            if (!AllowedUSizes.Contains(defaultUSize))
                return "גודל ארון חייב להיות 42U, 48U או 52U";
            if (racksPerRow <= 0)
                return "מספר הארונות בשורה חייב להיות גדול מ-0";
            if (racksPerRow > MaxRacksPerRow)
                return $"מספר הארונות בשורה לא יכול לעלות על {MaxRacksPerRow}";
            return null;
        }

        public static string RackLabel(int rowIndex, int position)
        {
            if (rowIndex >= 1 && rowIndex <= 26)
                return $"{(char)('A' + rowIndex - 1)}{position}";
            return $"R{rowIndex}-{position}";
        }

        private static string NewId() => Guid.NewGuid().ToString("N");

        private static RoomLayoutResult Ok(RoomLayout room) =>
            new() { Success = true, Room = room };

        private static RoomLayoutResult Fail(string error) =>
            new() { Success = false, Error = error };
    }

    // ─────────────────────────────────────────────────────────────
    // RoomLayoutService - instance class
    // כל מתודות ה-instance (עם _lock, Load, Save) כאן בלבד
    // ─────────────────────────────────────────────────────────────
    public class RoomLayoutService
    {
        private readonly string _filePath;
        private readonly object _lock = new();

        private static readonly JsonSerializerOptions JsonOptions = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            PropertyNameCaseInsensitive = true,
            WriteIndented = true
        };

        public RoomLayoutService()
            : this(PortalPaths.UnderFiles(@"dataCenterCache\room_layouts.json"))
        {
        }

        public RoomLayoutService(string filePath)
        {
            _filePath = filePath;
            var dir = Path.GetDirectoryName(_filePath);
            if (!string.IsNullOrEmpty(dir))
                Directory.CreateDirectory(dir);
        }

        public List<RoomLayout> GetRooms()
        {
            lock (_lock)
                return Load().Rooms;
        }

        public int GetUSize(string? rackId)
        {
            lock (_lock)
                return RoomLayoutLogic.GetUSize(Load(), rackId);
        }

        public RoomLayoutResult CreateRoom(CreateRoomRequest request)
        {
            lock (_lock)
            {
                var doc = Load();
                var result = RoomLayoutLogic.Create(
                    doc,
                    request.SiteName,
                    request.Orientation,
                    request.RowCount,
                    request.DefaultUSize,
                    request.RacksPerRow);
                if (result.Success)
                    Save(doc);
                return result;
            }
        }

        public RoomLayoutResult UpdateRoom(UpdateRoomRequest request)
        {
            lock (_lock)
            {
                var doc = Load();
                var result = RoomLayoutLogic.Update(
                    doc,
                    request.Id,
                    request.SiteName,
                    request.Orientation,
                    request.RowCount,
                    request.DefaultUSize,
                    request.RacksPerRow,
                    request.ConfirmDestructive,
                    request.RowRacksOverride);
                if (result.Success)
                    Save(doc);
                return result;
            }
        }

        // ✅ כאן - ב-RoomLayoutService (instance class)
        public RoomLayoutResult DeleteRoom(string? roomId)
        {
            lock (_lock)
            {
                var doc = Load();
                var result = RoomLayoutLogic.Delete(doc, roomId);
                if (result.Success)
                    Save(doc);
                return result;
            }
        }

        public RoomLayoutResult AddRackToRow(AddRackRequest request)
        {
            lock (_lock)
            {
                var doc = Load();
                var result = RoomLayoutLogic.AddRackToRow(
                    doc, request.RowId, request.USize);
                if (result.Success)
                    Save(doc);
                return result;
            }
        }

        public RoomLayoutResult UpdateRackUSize(UpdateRackUSizeRequest request)
        {
            lock (_lock)
            {
                var doc = Load();
                var result = RoomLayoutLogic.UpdateRackUSize(
                    doc, request.RackId, request.USize);
                if (result.Success)
                    Save(doc);
                return result;
            }
        }

        // ✅ כאן - ב-RoomLayoutService (instance class)
        public RoomLayoutResult UpdateRowRacksPerRow(UpdateRowRacksRequest request)
        {
            lock (_lock)
            {
                var doc = Load();
                var result = RoomLayoutLogic.UpdateRowRacksPerRow(
                    doc, request.RowId, request.RacksPerRow);
                if (result.Success)
                    Save(doc);
                return result;
            }
        }

        private RoomLayoutDocument Load()
        {
            if (!File.Exists(_filePath))
                return new RoomLayoutDocument();

            var json = File.ReadAllText(_filePath);
            var doc = JsonSerializer.Deserialize<RoomLayoutDocument>(json, JsonOptions)
                      ?? new RoomLayoutDocument();
            RoomLayoutLogic.Normalize(doc);
            return doc;
        }

        private void Save(RoomLayoutDocument doc)
        {
            var json = JsonSerializer.Serialize(doc, JsonOptions);
            var tmp = _filePath + ".tmp";
            File.WriteAllText(tmp, json);
            File.Move(tmp, _filePath, overwrite: true);
        }

        public RoomLayoutResult UpdateRoomImage(string? roomId, string? base64, string? mimeType)
        {
            lock (_lock)
            {
                var doc = Load();
                var room = doc.Rooms.FirstOrDefault(r => r.Id == roomId);
                if (room == null)
                    return new RoomLayoutResult { Success = false, Error = "החדר לא נמצא" };

                room.ImageBase64 = base64;
                room.ImageMimeType = mimeType;
                Save(doc);
                return new RoomLayoutResult { Success = true, Room = room };
            }
        }
    }

    // ─────────────────────────────────────────────────────────────
    // Models
    // ─────────────────────────────────────────────────────────────

    public class UpdateRowRacksRequest
    {
        public string RowId { get; set; } = "";
        public int RacksPerRow { get; set; }
    }
}

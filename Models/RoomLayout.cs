namespace NocPortal.Models
{
    /// <summary>
    /// Hierarchical room layout: Room → Row → Rack.
    /// Row count and rack height live on the children, not as the only source of truth.
    /// </summary>
    public class RoomLayoutDocument
    {
        public List<RoomLayout> Rooms { get; set; } = new();
    }

    public class RoomLayout
    {
        public string Id { get; set; } = string.Empty;
        public string SiteName { get; set; } = string.Empty;
        /// <summary>portrait | landscape</summary>
        public string Orientation { get; set; } = "portrait";
        /// <summary>Default U size used when generating new racks. Each rack still stores its own size.</summary>
        public int DefaultUSize { get; set; } = 42;
        /// <summary>How many racks to generate on a newly added row.</summary>
        public int RacksPerRow { get; set; } = 4;
        public List<RoomRow> Rows { get; set; } = new();
        public string? ImageBase64 { get; set; }  // ← הוסף
        public string? ImageMimeType { get; set; } // ← הוסף
    }

    public class RoomRow
    {
        public string Id { get; set; } = "";
        public string RoomId { get; set; } = "";
        public int Index { get; set; }
        public int RacksPerRow { get; set; } = 0;
        public List<RoomRack> Racks { get; set; } = new();
    }

    public class RoomRack
    {
        public string Id { get; set; } = string.Empty;
        public string RowId { get; set; } = string.Empty;
        public int PositionIndex { get; set; }
        /// <summary>42, 48, or 52.</summary>
        public int USize { get; set; } = 42;
        public string Label { get; set; } = string.Empty;
    }

    public class CreateRoomRequest
    {
        public string? SiteName { get; set; }
        public string? Orientation { get; set; }
        public int RowCount { get; set; }
        public int DefaultUSize { get; set; }
        public int RacksPerRow { get; set; } = 4;
    }

    public class UpdateRoomRequest
    {
        public string? Id { get; set; }
        public string? SiteName { get; set; }
        public string? Orientation { get; set; }
        public int RowCount { get; set; }
        public int DefaultUSize { get; set; }
        public int RacksPerRow { get; set; }
        public bool ConfirmDestructive { get; set; }
        public Dictionary<string, int>? RowRacksOverride { get; set; }
    }

    public class AddRackRequest
    {
        public string? RowId { get; set; }
        public int USize { get; set; }
    }

    public class UpdateRackUSizeRequest
    {
        public string? RackId { get; set; }
        public int USize { get; set; }
    }

    public class RoomLayoutResult
    {
        public bool Success { get; set; }
        public bool RequiresConfirmation { get; set; }
        public string? Error { get; set; }
        public string? Warning { get; set; }
        public RoomLayout? Room { get; set; }
    }
}

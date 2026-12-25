using NocPortal.Models;
using NocPortal.Services;
using Xunit;

namespace NocPortal.Tests;

public class RoomLayoutLogicTests
{
    [Fact]
    public void Create_PortraitTwoRows_Persists52UHierarchy()
    {
        var doc = new RoomLayoutDocument();
        var result = RoomLayoutLogic.Create(doc, "פתח תקווה", "portrait", 2, 52, 3);

        Assert.True(result.Success);
        var room = result.Room!;
        Assert.Equal("portrait", room.Orientation);
        Assert.Equal(2, room.Rows.Count);
        Assert.All(room.Rows, row =>
        {
            Assert.Equal(room.Id, row.RoomId);
            Assert.Equal(3, row.Racks.Count);
            Assert.All(row.Racks, rack =>
            {
                Assert.Equal(row.Id, rack.RowId);
                Assert.Equal(52, rack.USize);
            });
        });
        Assert.Equal(new[] { 1, 2 }, room.Rows.Select(r => r.Index).OrderBy(i => i));
    }

    [Fact]
    public void Create_LandscapeTwoRows_Persists48UAnd42U()
    {
        var doc = new RoomLayoutDocument();

        var landscape = RoomLayoutLogic.Create(doc, "רמת גן", "landscape", 2, 48, 2);
        var standard = RoomLayoutLogic.Create(doc, "רמת גן", "portrait", 2, 42, 2);

        Assert.True(landscape.Success);
        Assert.True(standard.Success);
        Assert.Equal("landscape", landscape.Room!.Orientation);
        Assert.All(landscape.Room.Rows.SelectMany(r => r.Racks), rack => Assert.Equal(48, rack.USize));
        Assert.All(standard.Room!.Rows.SelectMany(r => r.Racks), rack => Assert.Equal(42, rack.USize));
        Assert.Equal(2, doc.Rooms.Count);
    }

    [Fact]
    public void AddRackToRow_AllowsMixed42And52()
    {
        var doc = new RoomLayoutDocument();
        var created = RoomLayoutLogic.Create(doc, "Mixed", "portrait", 2, 42, 2);
        var row = created.Room!.Rows[0];

        var added = RoomLayoutLogic.AddRackToRow(doc, row.Id, 52);

        Assert.True(added.Success);
        var sizes = added.Room!.Rows.Single(r => r.Id == row.Id).Racks
            .OrderBy(r => r.PositionIndex)
            .Select(r => r.USize)
            .ToArray();
        Assert.Equal(new[] { 42, 42, 52 }, sizes);
        Assert.Equal(52, RoomLayoutLogic.GetUSize(doc, added.Room.Rows[0].Racks[^1].Id));
        Assert.Equal(42, RoomLayoutLogic.GetUSize(doc, "legacy-rack-not-in-layout"));
    }

    [Fact]
    public void Update_OrientationAndExtraRow_KeepsExistingRacks()
    {
        var doc = new RoomLayoutDocument();
        var created = RoomLayoutLogic.Create(doc, "Site A", "portrait", 2, 42, 2);
        var originalIds = created.Room!.Rows
            .SelectMany(r => r.Racks)
            .Select(r => r.Id)
            .ToHashSet();

        var updated = RoomLayoutLogic.Update(
            doc, created.Room.Id, "Site A", "landscape", 3, 42, 2, confirmDestructive: false);

        Assert.True(updated.Success);
        Assert.Equal("landscape", updated.Room!.Orientation);
        Assert.Equal(3, updated.Room.Rows.Count);
        var kept = updated.Room.Rows.SelectMany(r => r.Racks).Select(r => r.Id);
        Assert.True(originalIds.IsSubsetOf(kept.ToHashSet()));
    }

    [Fact]
    public void Update_FewerRowsWithoutConfirm_DoesNotDelete()
    {
        var doc = new RoomLayoutDocument();
        var created = RoomLayoutLogic.Create(doc, "Site A", "portrait", 2, 52, 2);
        var before = created.Room!.Rows.Count;

        var blocked = RoomLayoutLogic.Update(
            doc, created.Room.Id, "Site A", "portrait", 1, 52, 2, confirmDestructive: false);

        Assert.False(blocked.Success);
        Assert.True(blocked.RequiresConfirmation);
        Assert.Equal(before, created.Room.Rows.Count);
        Assert.Equal(4, created.Room.Rows.Sum(r => r.Racks.Count));
    }

    [Fact]
    public void Update_FewerRowsWithConfirm_DropsOnlyTrailingRow()
    {
        var doc = new RoomLayoutDocument();
        var created = RoomLayoutLogic.Create(doc, "Site A", "portrait", 2, 48, 2);
        var firstRowId = created.Room!.Rows.OrderBy(r => r.Index).First().Id;
        var firstRackIds = created.Room.Rows.Single(r => r.Id == firstRowId).Racks.Select(r => r.Id).ToArray();

        var updated = RoomLayoutLogic.Update(
            doc, created.Room.Id, "Site A", "landscape", 1, 48, 2, confirmDestructive: true);

        Assert.True(updated.Success);
        Assert.Single(updated.Room!.Rows);
        Assert.Equal(firstRowId, updated.Room.Rows[0].Id);
        Assert.Equal(firstRackIds, updated.Room.Rows[0].Racks.Select(r => r.Id));
    }

    [Fact]
    public void Update_RoomRackSize_DoesNotOverwriteCustomRack()
    {
        var doc = new RoomLayoutDocument();
        var created = RoomLayoutLogic.Create(doc, "Site A", "portrait", 1, 42, 1);
        var row = created.Room!.Rows[0];
        var standardId = row.Racks[0].Id;
        var added = RoomLayoutLogic.AddRackToRow(doc, row.Id, 52);
        var customId = added.Room!.Rows[0].Racks.Single(r => r.USize == 52).Id;

        var grown = RoomLayoutLogic.Update(
            doc, created.Room.Id, "Site A", "portrait", 1, 48, 2, confirmDestructive: false);

        Assert.True(grown.Success);
        var racks = grown.Room!.Rows[0].Racks;
        Assert.Equal(48, racks.Single(r => r.Id == standardId).USize);
        Assert.Equal(52, racks.Single(r => r.Id == customId).USize);
    }

    [Theory]
    [InlineData("", "portrait", 2, 42, 2)]
    [InlineData("Site", "", 2, 42, 2)]
    [InlineData("Site", "portrait", 0, 42, 2)]
    [InlineData("Site", "portrait", 2, 47, 2)]
    [InlineData("Site", "sideways", 2, 52, 2)]
    public void Create_RejectsInvalidFields(
        string site, string orientation, int rows, int uSize, int racksPerRow)
    {
        var doc = new RoomLayoutDocument();
        var result = RoomLayoutLogic.Create(doc, site, orientation, rows, uSize, racksPerRow);
        Assert.False(result.Success);
        Assert.Empty(doc.Rooms);
    }

    [Fact]
    public void Update_PreservesMixedRacksPerRow_WhenOverridesProvided()
    {
        var doc = new RoomLayoutDocument();
        var created = RoomLayoutLogic.Create(doc, "Site A", "portrait", 2, 52, 4);
        var firstRow = created.Room!.Rows.Single(r => r.Index == 1);
        var secondRow = created.Room.Rows.Single(r => r.Index == 2);

        var shortened = RoomLayoutLogic.UpdateRowRacksPerRow(doc, secondRow.Id, 2);
        Assert.True(shortened.Success);

        var updated = RoomLayoutLogic.Update(
            doc, created.Room.Id, "Site A", "portrait", 2, 52, 4,
            confirmDestructive: false,
            rowRacksOverride: new Dictionary<string, int>
            {
                [firstRow.Id] = 4,
                [secondRow.Id] = 2
            });

        Assert.True(updated.Success);
        Assert.Equal(4, updated.Room!.Rows.Single(r => r.Id == firstRow.Id).Racks.Count);
        Assert.Equal(2, updated.Room.Rows.Single(r => r.Id == secondRow.Id).Racks.Count);
        Assert.Equal(2, updated.Room.Rows.Single(r => r.Id == secondRow.Id).RacksPerRow);
    }

    [Fact]
    public void Update_WarnsUsingPerRowOverride_NotGlobalDefault()
    {
        var doc = new RoomLayoutDocument();
        var created = RoomLayoutLogic.Create(doc, "Site A", "portrait", 1, 52, 4);
        var row = created.Room!.Rows[0];

        var blocked = RoomLayoutLogic.Update(
            doc, created.Room.Id, "Site A", "portrait", 1, 52, 4,
            confirmDestructive: false,
            rowRacksOverride: new Dictionary<string, int> { [row.Id] = 2 });

        Assert.False(blocked.Success);
        Assert.True(blocked.RequiresConfirmation);
        Assert.Contains("2", blocked.Warning);
        Assert.Equal(4, created.Room.Rows[0].Racks.Count);
    }

    [Fact]
    public void Service_RoundTripsHierarchy()
    {
        var path = Path.Combine(Path.GetTempPath(), "room-layouts-" + Guid.NewGuid().ToString("N") + ".json");
        var service = new RoomLayoutService(path);
        try
        {
            var created = service.CreateRoom(new CreateRoomRequest
            {
                SiteName = "QA Site",
                Orientation = "landscape",
                RowCount = 2,
                DefaultUSize = 52,
                RacksPerRow = 2
            });
            Assert.True(created.Success);

            var rowId = created.Room!.Rows[0].Id;
            var mixed = service.AddRackToRow(new AddRackRequest { RowId = rowId, USize = 42 });
            Assert.True(mixed.Success);

            var reloaded = new RoomLayoutService(path).GetRooms().Single();
            Assert.Equal("landscape", reloaded.Orientation);
            Assert.Equal(2, reloaded.Rows.Count);
            Assert.Equal(new[] { 52, 52, 42 }, reloaded.Rows[0].Racks
                .OrderBy(r => r.PositionIndex)
                .Select(r => r.USize));
            Assert.Equal(42, service.GetUSize(reloaded.Rows[0].Racks[^1].Id));
            Assert.Equal(42, service.GetUSize("not-a-managed-rack"));
        }
        finally
        {
            if (File.Exists(path)) File.Delete(path);
        }
    }
}

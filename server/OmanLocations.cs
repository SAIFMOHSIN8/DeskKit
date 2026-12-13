using System.Text.Json;

internal static class OmanLocations
{
    private static readonly Governorate[] Governorates = JsonSerializer.Deserialize<Governorate[]>(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "oman-locations.json")),
        new JsonSerializerOptions(JsonSerializerDefaults.Web))
        ?? throw new InvalidOperationException("DeskKit could not load the Oman locations catalog.");

    public static OrderLocation? Find(string? governorateId, string? wilayatId)
    {
        var governorate = Array.Find(Governorates, entry => entry.Id == governorateId);
        if (governorate is null) return null;

        var wilayat = Array.Find(governorate.Wilayats, entry => entry.Id == wilayatId);
        return wilayat is null ? null : new(governorate.Name, governorate.Arabic, wilayat.Name, wilayat.Arabic);
    }

    private sealed record Governorate(string Id, string Name, string Arabic, Wilayat[] Wilayats);
    private sealed record Wilayat(string Id, string Name, string Arabic);
}

internal sealed record OrderLocation(string Governorate, string GovernorateArabic, string Wilayat, string WilayatArabic);

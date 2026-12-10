internal static class ProductPhotos
{
    private const int MaxBytes = 5 * 1024 * 1024;
    private const int MaxEncodedLength = (MaxBytes + 2) / 3 * 4;

    public static ProductPhoto? Read(string encoded)
    {
        if (encoded.Length > MaxEncodedLength) return null;

        byte[] data;
        try { data = Convert.FromBase64String(encoded); }
        catch (FormatException) { return null; }

        if (data.Length > MaxBytes) return null;
        var contentType = Identify(data);
        return contentType is null ? null : new ProductPhoto
        {
            Id = Guid.NewGuid(),
            ContentType = contentType,
            Data = data,
        };
    }

    private static string? Identify(ReadOnlySpan<byte> data)
    {
        if (data.Length >= 33 && data.StartsWith(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 })
            && data.Slice(12, 4).SequenceEqual("IHDR"u8)) return "image/png";
        if (data.Length >= 12 && data[0] == 0xff && data[1] == 0xd8 && data[2] == 0xff
            && data[^2] == 0xff && data[^1] == 0xd9) return "image/jpeg";
        if (data.Length >= 20 && data.StartsWith("RIFF"u8) && data.Slice(8, 4).SequenceEqual("WEBP"u8)
            && (data.Slice(12, 4).SequenceEqual("VP8 "u8) || data.Slice(12, 4).SequenceEqual("VP8L"u8)
                || data.Slice(12, 4).SequenceEqual("VP8X"u8))
            && System.Buffers.Binary.BinaryPrimitives.ReadUInt32LittleEndian(data.Slice(4, 4)) == data.Length - 8)
        {
            return "image/webp";
        }

        return null;
    }
}

// Open XML SDK 의 스키마 검사 (Word 가 "읽을 수 없는 내용" 복구 창을 띄우는 문서를 미리 잡는다). 파일마다 "이름: 오류 수" 와 오류 줄
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Validation;

foreach (var f in args.OrderBy(a => a, StringComparer.Ordinal))
{
    using var doc = WordprocessingDocument.Open(f, false);
    var errors = new OpenXmlValidator(DocumentFormat.OpenXml.FileFormatVersions.Office2019).Validate(doc).ToList();
    Console.WriteLine($"{Path.GetFileName(f)}: {errors.Count}");
    foreach (var e in errors.Take(20))
        Console.WriteLine($"  {e.Part?.Uri} {e.Path?.XPath} {e.Description}");
}

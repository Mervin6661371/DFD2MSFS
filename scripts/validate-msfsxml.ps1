param(
    [Parameter(Mandatory = $true)]
    [string]$XmlRoot,

    [Parameter(Mandatory = $true)]
    [string]$SchemaPath
)

$resolvedRoot = (Resolve-Path -LiteralPath $XmlRoot).Path
$resolvedSchema = (Resolve-Path -LiteralPath $SchemaPath).Path
$schemaSet = [System.Xml.Schema.XmlSchemaSet]::new()
$null = $schemaSet.Add($null, $resolvedSchema)
$schemaSet.Compile()

$files = Get-ChildItem -LiteralPath $resolvedRoot -Filter '*.xml' -File -Recurse |
    Sort-Object FullName
$errors = [System.Collections.Generic.List[object]]::new()
$validated = 0

foreach ($file in $files) {
    $settings = [System.Xml.XmlReaderSettings]::new()
    $settings.ValidationType = [System.Xml.ValidationType]::Schema
    $settings.Schemas = $schemaSet
    $settings.ValidationFlags =
        [System.Xml.Schema.XmlSchemaValidationFlags]::ReportValidationWarnings
    $handler = [System.Xml.Schema.ValidationEventHandler]{
        param($sender, $eventArgs)
        $errors.Add([pscustomobject]@{
            File = $file.FullName
            Severity = $eventArgs.Severity
            Message = $eventArgs.Message
        })
    }
    $settings.add_ValidationEventHandler($handler)

    try {
        $reader = [System.Xml.XmlReader]::Create($file.FullName, $settings)
        try {
            while ($reader.Read()) {}
        }
        finally {
            $reader.Dispose()
        }
        $validated++
    }
    catch {
        $errors.Add([pscustomobject]@{
            File = $file.FullName
            Severity = 'Error'
            Message = $_.Exception.Message
        })
    }
}

$errors | Select-Object -First 100 | Format-Table -Wrap -AutoSize
[pscustomobject]@{
    XmlFiles = $files.Count
    Parsed = $validated
    Errors = @($errors | Where-Object Severity -eq 'Error').Count
    Warnings = @($errors | Where-Object Severity -eq 'Warning').Count
} | Format-List

if (@($errors | Where-Object Severity -eq 'Error').Count -gt 0) {
    exit 1
}

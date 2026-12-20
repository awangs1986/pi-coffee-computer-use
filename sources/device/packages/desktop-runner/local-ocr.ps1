# The input is the guarded window bitmap. Never request a desktop screenshot
# or return pixels, and never create a clickable VisualGuard sample for OCR.
function Read-LocalText([Drawing.Bitmap]$Bitmap) {
  try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $engine=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]::TryCreateFromUserProfileLanguages()
    if(!$engine){return @{unavailable=$true}}
    $outputType=[Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
    $format=[Windows.Graphics.Imaging.BitmapPixelFormat,Windows.Foundation,ContentType=WindowsRuntime]::Bgra8
    $alpha=[Windows.Graphics.Imaging.BitmapAlphaMode,Windows.Foundation,ContentType=WindowsRuntime]::Ignore
    $software=[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Foundation,ContentType=WindowsRuntime]
  } catch {return @{unavailable=$true}}
  $box=[Drawing.Rectangle]::new(0,0,$Bitmap.Width,$Bitmap.Height)
  $bits=$Bitmap.LockBits($box,[Drawing.Imaging.ImageLockMode]::ReadOnly,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
  try {
    if($bits.Stride -ne 4*$Bitmap.Width){throw 'Unknown layout'}
    $pixels=[byte[]]::new($bits.Stride*$Bitmap.Height)
    [Runtime.InteropServices.Marshal]::Copy($bits.Scan0,$pixels,0,$pixels.Length)
  } finally {$Bitmap.UnlockBits($bits)}
  $buffer=[System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($pixels)
  $inputBitmap=$software::CreateCopyFromBuffer($buffer,$format,$Bitmap.Width,$Bitmap.Height,$alpha)
  try {
    $asTask=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
      $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
    } | Select-Object -First 1
    $op=$engine.RecognizeAsync($inputBitmap)
    $task=$asTask.MakeGenericMethod($outputType).Invoke($null,@($op))
    if(!$task.Wait(3000)){throw 'OCR timeout'}
    $text=[string]$task.Result.Text
    return @{text=$text.Substring(0,[Math]::Min(3072,$text.Length));truncated=($text.Length -gt 3072)}
  } finally {$inputBitmap.Dispose()}
}

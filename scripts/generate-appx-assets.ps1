param(
  [string]$RepositoryRoot = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

if (-not [IO.Path]::IsPathRooted($RepositoryRoot)) {
  $RepositoryRoot = Join-Path (Get-Location).Path $RepositoryRoot
}
$RepositoryRoot = (Resolve-Path -LiteralPath $RepositoryRoot).Path

function New-AppxAssets {
  param(
    [Parameter(Mandatory = $true)][string]$IconPath,
    [Parameter(Mandatory = $true)][string]$OutputDirectory
  )

  if (-not (Test-Path -LiteralPath $IconPath -PathType Leaf)) {
    throw "App icon not found: $IconPath"
  }

  New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
  $source = [System.Drawing.Image]::FromFile($IconPath)
  $specs = @(
    @{ Name = 'StoreLogo.png'; Width = 50; Height = 50 },
    @{ Name = 'Square44x44Logo.png'; Width = 44; Height = 44 },
    @{ Name = 'Square150x150Logo.png'; Width = 150; Height = 150 },
    @{ Name = 'Wide310x150Logo.png'; Width = 310; Height = 150 },
    @{ Name = 'LargeTile.png'; Width = 310; Height = 310 },
    @{ Name = 'SmallTile.png'; Width = 71; Height = 71 }
  )

  try {
    foreach ($spec in $specs) {
      $bitmap = [System.Drawing.Bitmap]::new(
        $spec.Width,
        $spec.Height,
        [System.Drawing.Imaging.PixelFormat]::Format32bppArgb
      )
      $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
      try {
        $graphics.Clear([System.Drawing.Color]::FromArgb(255, 11, 16, 32))
        $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
        $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

        $scale = [Math]::Min(
          $spec.Width / [double]$source.Width,
          $spec.Height / [double]$source.Height
        )
        $drawWidth = [int][Math]::Round($source.Width * $scale)
        $drawHeight = [int][Math]::Round($source.Height * $scale)
        $x = [int][Math]::Floor(($spec.Width - $drawWidth) / 2)
        $y = [int][Math]::Floor(($spec.Height - $drawHeight) / 2)
        $graphics.DrawImage($source, $x, $y, $drawWidth, $drawHeight)
        $bitmap.Save(
          (Join-Path $OutputDirectory $spec.Name),
          [System.Drawing.Imaging.ImageFormat]::Png
        )
      }
      finally {
        $graphics.Dispose()
        $bitmap.Dispose()
      }
    }
  }
  finally {
    $source.Dispose()
  }
}

New-AppxAssets -IconPath (Join-Path $RepositoryRoot 'apps\presenter\build\icon.png') -OutputDirectory (Join-Path $RepositoryRoot 'apps\presenter\build\appx')
New-AppxAssets -IconPath (Join-Path $RepositoryRoot 'apps\server-windows\build\icon.png') -OutputDirectory (Join-Path $RepositoryRoot 'apps\server-windows\build\appx')

Write-Output 'Generated the Microsoft Store tile assets for Anthem Presenter and Anthem Server.'

param(
    [ValidatePattern('^COM[0-9]+$')][string]$Port = 'COM8',
    [int]$BaudRate = 9600
)
$ErrorActionPreference = 'Stop'
$serial = [System.IO.Ports.SerialPort]::new($Port, $BaudRate, [System.IO.Ports.Parity]::None, 8, [System.IO.Ports.StopBits]::One)
$serial.Handshake = [System.IO.Ports.Handshake]::None
$serial.WriteTimeout = 5000
$serial.ReadTimeout = 1500
try {
    $serial.Open()
    Write-Output "Puerto $Port abierto a $BaudRate baudios."
    $ticket = "M58 LL - PRUEBA DE CONEXION`n--------------------------------`nTransporte: Bluetooth / Serial`nFecha: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')`n`n1 x Comprobante de prueba   1.00`n--------------------------------`nTOTAL                      1.00`n`nSi puede leer esto, el envio`na la impresora ha funcionado.`n`n`n`n"
    [byte[]]$bytes = @(27,64,28,46) + [System.Text.Encoding]::ASCII.GetBytes($ticket)
    $serial.Write($bytes, 0, $bytes.Length)
    Start-Sleep -Milliseconds 800
    Write-Output "Enviados $($bytes.Length) bytes ESC/POS. Verifique el papel: el envio no confirma la impresion fisica."
} finally {
    if ($serial.IsOpen) { $serial.Close() }
    $serial.Dispose()
}

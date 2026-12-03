@echo off
rem Demet yerel başlatıcı: file:// açılışı engellenirse çift tıklayın. Yalnız 127.0.0.1'e bağlanır.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Demet-Yerel-Baslat.ps1"

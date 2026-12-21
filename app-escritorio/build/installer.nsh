; Instalador de Veterinaria Castro (plan, Fase 12). electron-builder lo incluye antes de sus plantillas.
; El mismo instalador instala y actualiza: no deja instalar una versión más vieja, cierra el programa si está abierto,
; corre el programa nuevo con --actualizar (copia de la base y migraciones) y, si eso falla, vuelve a dejar el anterior.

!include "WordFunc.nsh"
; Con customCheckAppRunning, la plantilla ya no incluye esto: lo usa _CHECK_APP_RUNNING.
!include "getProcessInfo.nsh"
Var pid

!ifndef BUILD_UNINSTALLER
  Var vcOldVersion
  Var vcOldDir
  Var vcOldUninstall
  Var vcOldQuietUninstall
  Var vcOldIcon
  Var vcOldSaved
!endif

; Textos estándar de electron-builder en español, impersonales (RD-22). Van aquí porque customHeader se inserta
; después de los LangString de messages.yml y assistedMessages.yml, y el último que se define es el que queda.
!macro customHeader
  !pragma warning push
  !pragma warning disable 6030
  LangString win7Required 3082 "Se necesita Windows 7 o una versión más nueva."
  LangString x64WinRequired 3082 "Se necesita Windows de 64 bits."
  LangString appRunning 3082 "${PRODUCT_NAME} está abierta.$\r$\nHacer clic en Aceptar para cerrarla y seguir. Si no se cierra, cerrarla a mano."
  LangString appClosing 3082 "Cerrando ${PRODUCT_NAME}..."
  LangString appCannotBeClosed 3082 "No se pudo cerrar ${PRODUCT_NAME}.$\r$\nCerrarla a mano y hacer clic en Reintentar para seguir."
  LangString installing 3082 "Instalando, un momento..."
  LangString areYouSureToUninstall 3082 "¿Desinstalar ${PRODUCT_NAME}? Los datos de la sucursal se conservan."
  LangString decompressionFailed 3082 "No se pudieron descomprimir los archivos del programa. Volver a ejecutar el instalador."
  LangString uninstallFailed 3082 "No se pudo quitar la versión anterior del programa. Cerrar ${PRODUCT_NAME} si está abierta y volver a ejecutar el instalador. Detalle"
  LangString selectUserMode 3082 "Elegir si el programa queda para todos los usuarios o solo para el usuario actual."
  LangString whichInstallationRemove 3082 "El programa está instalado para todos los usuarios y para el usuario actual.$\r$\n¿Qué instalación se quita?"
  LangString onlyForMe 3082 "Solo para el usuario actual."
  LangString loginWithAdminAccount 3082 "Para seguir, hay que iniciar sesión con una cuenta del grupo de administradores..."
  !pragma warning pop
!macroend

; Siempre para el usuario actual: no pide permisos de administrador ni pregunta para quién instalar.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customInit
  StrCpy $vcOldSaved "0"
  ReadRegStr $vcOldVersion SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
  ReadRegStr $vcOldDir SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
  ReadRegStr $vcOldUninstall SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
  ReadRegStr $vcOldQuietUninstall SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString
  ReadRegStr $vcOldIcon SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayIcon
  ${if} $vcOldVersion != ""
    ${VersionCompare} "${VERSION}" "$vcOldVersion" $R0
    ${if} $R0 == "2"
      MessageBox MB_OK|MB_ICONSTOP "Esta computadora tiene la versión $vcOldVersion de ${PRODUCT_NAME}, más nueva que la de este instalador (${VERSION}). No se instaló nada. Para actualizar, usar el instalador de una versión más nueva." /SD IDOK
      SetErrorLevel 5
      Quit
    ${endif}
  ${endif}
!macroend

; Después de cerrar el programa abierto, y antes de que la plantilla desinstale la versión anterior, guarda una copia
; de esa versión para poder volver a ella.
!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
  !ifndef BUILD_UNINSTALLER
    ${if} $vcOldDir != ""
    ${andIf} ${FileExists} "$vcOldDir\${APP_EXECUTABLE_FILENAME}"
      DetailPrint "Guardando la versión $vcOldVersion por si hay que volver a ella..."
      CreateDirectory "$PLUGINSDIR\programa-anterior"
      ClearErrors
      CopyFiles /SILENT "$vcOldDir\*.*" "$PLUGINSDIR\programa-anterior"
      ${if} ${Errors}
        MessageBox MB_OK|MB_ICONSTOP "No se pudo guardar una copia de la versión instalada antes de actualizar, así que no se cambió nada. Revisar que haya espacio libre en el disco y volver a ejecutar el instalador." /SD IDOK
        SetErrorLevel 6
        Quit
      ${endif}
      StrCpy $vcOldSaved "1"
    ${endif}
  !endif
!macroend

; Después de --actualizar pueden quedar procesos hijos de Electron con archivos de la carpeta abiertos. Una sola llamada a
; PowerShell les da _GRACE segundos y cierra a la fuerza los que siguen; sin PowerShell no cierra nada.
!macro vcCloseProgramProcesses _GRACE _TIMEOUT
  ${WordReplace} "$INSTDIR\" "'" "''" "+" $R6
  nsExec::Exec /TIMEOUT=${_TIMEOUT} `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$d = '$R6'; function Get-Held { Get-CimInstance Win32_Process | ? { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$d, [StringComparison]::OrdinalIgnoreCase) } }; $$p = @(Get-Held); if ($$p.Count -gt 0 -and ${_GRACE} -gt 0) { Get-Process -Id $$p.ProcessId -ErrorAction SilentlyContinue | Wait-Process -Timeout ${_GRACE} -ErrorAction SilentlyContinue; $$p = @(Get-Held) }; $$p | % { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
  Pop $R6
!macroend

!macro customInstall
  DetailPrint "Actualizando la base de datos de la sucursal..."
  ClearErrors
  ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --actualizar' $R1
  ${if} ${Errors}
    StrCpy $R1 "error"
  ${endif}
  ${if} $R1 != "0"
    ${if} $vcOldSaved == "1"
      DetailPrint "Volviendo a la versión $vcOldVersion..."
      SetOutPath "$PLUGINSDIR"
      DetailPrint "Cerrando ${PRODUCT_NAME} para volver a la versión anterior..."
      !insertmacro vcCloseProgramProcesses 5 15000
      ; El antivirus puede tener abierto por un momento un archivo recién copiado: se reintenta, en menos de un minuto
      ; en el peor caso, porque cada llamada a PowerShell tiene tope.
      StrCpy $R3 0
      ${Do}
        IntOp $R3 $R3 + 1
        ClearErrors
        RMDir /r "$INSTDIR"
        ${if} ${FileExists} "$vcOldDir\*.*"
          RMDir /r "$vcOldDir"
        ${endif}
        CreateDirectory "$vcOldDir"
        CopyFiles /SILENT "$PLUGINSDIR\programa-anterior\*.*" "$vcOldDir"
        ${ifNot} ${Errors}
          StrCpy $R2 "0"
          ${Break}
        ${endif}
        StrCpy $R2 "1"
        ${if} $R3 >= 5
          ${Break}
        ${endif}
        Sleep 1500
        DetailPrint "Reintentando volver a la versión $vcOldVersion..."
        !insertmacro vcCloseProgramProcesses 0 8000
      ${Loop}
      ; El registro vuelve a la versión anterior aunque la copia falle: así su instalador no se toma como una versión vieja.
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion "$vcOldVersion"
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString "$vcOldUninstall"
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString "$vcOldQuietUninstall"
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayIcon "$vcOldIcon"
      WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation "$vcOldDir"
      ${if} $R2 == "1"
        MessageBox MB_OK|MB_ICONSTOP "No se pudo actualizar la base de datos de la sucursal y tampoco se pudo volver a dejar la versión $vcOldVersion. La base quedó como estaba. Volver a ejecutar el instalador de la versión $vcOldVersion para seguir trabajando con los mismos datos. El detalle quedó en el archivo errores.log de la carpeta de datos." /SD IDOK
        SetErrorLevel 8
        Quit
      ${endif}
      ; Los accesos directos se acaban de crear hacia la carpeta nueva: vuelven a apuntar a la anterior.
      ${if} ${FileExists} "$newDesktopLink"
        CreateShortCut "$newDesktopLink" "$vcOldDir\${APP_EXECUTABLE_FILENAME}" "" "$vcOldDir\${APP_EXECUTABLE_FILENAME}" 0
        WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
      ${endif}
      ${if} ${FileExists} "$newStartMenuLink"
        CreateShortCut "$newStartMenuLink" "$vcOldDir\${APP_EXECUTABLE_FILENAME}" "" "$vcOldDir\${APP_EXECUTABLE_FILENAME}" 0
        WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
      ${endif}
      MessageBox MB_OK|MB_ICONSTOP "No se pudo actualizar la base de datos de la sucursal. La base quedó como estaba y se volvió a dejar la versión $vcOldVersion, que sigue funcionando con los mismos datos. El detalle quedó en el archivo errores.log de la carpeta de datos." /SD IDOK
    ${else}
      MessageBox MB_OK|MB_ICONSTOP "No se pudo preparar la base de datos de la sucursal, que quedó como estaba. Cerrar ${PRODUCT_NAME} si está abierta y volver a ejecutar el instalador. Si sale el mismo aviso, seguir la sección Volver a la base de antes de actualizar de la guía de instalación." /SD IDOK
    ${endif}
    SetErrorLevel 7
    Quit
  ${endif}
!macroend

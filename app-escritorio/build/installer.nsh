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

!macro customInstall
  DetailPrint "Actualizando la base de datos de la sucursal..."
  ClearErrors
  ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --actualizar' $R1
  ${if} ${Errors}
    StrCpy $R1 "sin respuesta"
  ${endif}
  ${if} $R1 != "0"
    ${if} $vcOldSaved == "1"
      DetailPrint "Volviendo a la versión $vcOldVersion..."
      SetOutPath "$PLUGINSDIR"
      RMDir /r "$INSTDIR"
      RMDir /r "$vcOldDir"
      CreateDirectory "$vcOldDir"
      CopyFiles /SILENT "$PLUGINSDIR\programa-anterior\*.*" "$vcOldDir"
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion "$vcOldVersion"
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString "$vcOldUninstall"
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString "$vcOldQuietUninstall"
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayIcon "$vcOldIcon"
      WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation "$vcOldDir"
      ; Los accesos directos se acaban de crear hacia la carpeta nueva: vuelven a apuntar a la anterior.
      ${if} ${FileExists} "$newDesktopLink"
        CreateShortCut "$newDesktopLink" "$vcOldDir\${APP_EXECUTABLE_FILENAME}" "" "$vcOldDir\${APP_EXECUTABLE_FILENAME}" 0
      ${endif}
      ${if} ${FileExists} "$newStartMenuLink"
        CreateShortCut "$newStartMenuLink" "$vcOldDir\${APP_EXECUTABLE_FILENAME}" "" "$vcOldDir\${APP_EXECUTABLE_FILENAME}" 0
      ${endif}
      MessageBox MB_OK|MB_ICONSTOP "No se pudo actualizar la base de datos de la sucursal (código $R1). La base quedó como estaba y se volvió a dejar la versión $vcOldVersion, que sigue funcionando con los mismos datos. El detalle quedó en el archivo errores.log de la carpeta de datos." /SD IDOK
    ${else}
      MessageBox MB_OK|MB_ICONSTOP "No se pudo preparar la base de datos de la sucursal (código $R1). Volver a ejecutar el instalador; si sale el mismo aviso, revisar el archivo errores.log de la carpeta de datos." /SD IDOK
    ${endif}
    SetErrorLevel 7
    Quit
  ${endif}
!macroend

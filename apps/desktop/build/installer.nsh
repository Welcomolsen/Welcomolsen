; Autorise la synchronisation Wi-Fi (port 47820) dans le pare-feu Windows, réseaux privés uniquement.
!macro customInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="FORDIV Gestion - synchro"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="FORDIV Gestion - synchro" dir=in action=allow protocol=TCP localport=47820 profile=private enable=yes'
!macroend
!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="FORDIV Gestion - synchro"'
!macroend

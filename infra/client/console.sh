# Console du serveur, côté serveur. Chargé par qerp.sh. Rien de ce qui vient de la page n'est cru : la demande est d'abord retirée de sa portée,
# son action doit être dans la liste, et chaque valeur suivre sa règle.
# Port et adresse d'écoute : dans reglages.env dès l'installation, sinon dans l'environnement de la commande.
cconsole() { local n v; for n in QERP_CONSOLE_PORT QERP_CONSOLE_ECOUTE QERP_FUSEAU; do v="$([ ! -f reglages.env ] || reglage "$n")"; [ -n "${!n:-}" ] || [ -z "$v" ] || export "$n=$v"; done
  docker compose -p qerp-console -f console.yml "$@"; }

# Réglages modifiables à l'écran : nom, règle. Le reste de reglages.env n'est ni montré, ni modifiable d'ici.
REGLAGES_ECRAN='QERP_SAUVEGARDE_HEURE ([0-9]|1[0-9]|2[0-3])
QERP_SAUVEGARDES /(mnt|media|srv|sauvegardes)(/[A-Za-z0-9._-]+)+
QERP_FUSEAU [A-Za-z_]+(/[A-Za-z_+-]+)*
QERP_IDENTITY_LDAP_HOSTS [A-Za-z0-9.:=,-]+
QERP_IDENTITY_KERBEROS_PRINCIPAL HTTP/[A-Za-z0-9.-]+@[A-Za-z0-9.-]+
QERP_IDENTITY_SSO_ISSUERS [A-Za-z0-9.:/=,_~-]+
QERP_AI_BASE_URL https?://[A-Za-z0-9.:/_-]+
QERP_AI_API_KEY [A-Za-z0-9._-]+
QERP_AI_MODEL [A-Za-z0-9.:,/_-]+
QERP_API_MEMOIRE [0-9]{1,3}g
QERP_DB_SHARED_BUFFERS [0-9]{1,5}(MB|GB)'

ecrire_etat() {
  local t=console/etat/.etat f=console/etat/etat n r d
  {
    echo "version|$VERSION"; echo "agent|$(date +%s)"; echo "memoire|$(awk '/MemTotal/ {print int($2/1048576+0.5)}' /proc/meminfo)"
    echo "disque_libre|$(df -Pk . | awk 'NR==2 {print int($4/1048576)}')"
    if [ -f reglages.env ]; then
      echo "installe|oui"; echo "adresse|$(reglage QERP_ADRESSE)"
      echo "certificat_fin|$(openssl x509 -in certificats/qerp.crt -noout -enddate 2>/dev/null | cut -d= -f2)"
      dc ps -a --format 'service|{{.Service}}|{{.State}}|{{.Health}}' 2>/dev/null
      echo "comptes|$(dc exec -T postgres psql -U postgres -d qerp -Atc 'SELECT count(*) FROM auth.users' 2>/dev/null)"
      for n in QERP_SMTP_HOST QERP_SMTP_PORT QERP_SMTP_USERNAME QERP_SMTP_FROM; do echo "reglage|$n|$(reglage "$n")"; done
      while read -r n r; do case "$n" in *KEY*) [ -z "$(reglage "$n")" ] || echo "reglage|$n|(enregistrée)";; *) echo "reglage|$n|$(reglage "$n")";; esac; done <<< "$REGLAGES_ECRAN"
      for n in qerp.keytab autorite-interne.pem; do [ ! -f "secrets/$n" ] || echo "fichier|$n"; done
      sauvegardes 2>/dev/null | head -80 | awk '{print "sauvegarde|" $1 " " $2 "|" $3}'
    else echo "installe|non"; fi
  } > "$t" 2>/dev/null || true
  chmod 644 "$t"; mv "$t" "$f"
}

champ() { # valeur d'une demande : une ligne, 2000 caractères au plus
  [ -f "$D/$1" ] || return 0
  [ "$(stat -c %s "$D/$1")" -le 2000 ] && [ "$(wc -l < "$D/$1")" -eq 0 ] || stop "Valeur refusée : $1"
  cat "$D/$1"
}
fichier() { [ -f "$D/$1" ] && [ "$(stat -c %s "$D/$1")" -le 200000 ]; }

# Jamais le dossier lui-même : les programmes en marche le gardent ouvert et ne verraient plus le nouveau.
remettre() { find "$1" -mindepth 1 -delete; cp -a "$1.avant/." "$1/"; rm -rf "$1.avant"; }

poser_certificat() { # remplace certificats/, ou remet l'ancien si le nouveau ne convient pas
  fichier certificat && fichier cle || stop "Donner le certificat et sa clé."
  mkdir -p certificats; rm -rf certificats.avant; cp -a certificats certificats.avant
  install -m 600 "$D/certificat" certificats/qerp.crt; install -m 600 "$D/cle" certificats/qerp.key
  if ! (certificat "$1"); then remettre certificats; exit 1; fi
  if en_marche && ! dc exec -T web nginx -t; then remettre certificats; stop "Le site refuse ce certificat : l'ancien reste en place."; fi
  rm -rf certificats.avant
}
en_marche() { [ -f reglages.env ] && dc ps --status running --services 2>/dev/null | grep -qx web; }

reglages_ecran() {
  local n r v change=non fichiers=non
  trap 'rm -rf reglages.avant secrets.avant' EXIT
  cp -a reglages.env reglages.avant; rm -rf secrets.avant; mkdir -p secrets; cp -a secrets secrets.avant
  if [ -f "$D/QERP_AI_BASE_URL" ] && [ ! -f "$D/QERP_AI_API_KEY" ] && [ -n "$(reglage QERP_AI_API_KEY)" ] && [ "$(champ QERP_AI_BASE_URL)" != "$(reglage QERP_AI_BASE_URL)" ]; then
    stop "Adresse du service d'analyse changée : saisir aussi sa clé."; fi
  while read -r n r; do
    [ -f "$D/$n" ] || continue
    v="$(champ "$n")"; [ "$v" != "$(reglage "$n")" ] || continue # posé à la main : gardé tel quel
    [ -z "$v" ] || [[ "$v" =~ ^($r)$ ]] || { mv reglages.avant reglages.env; stop "Valeur refusée : $n"; }
    if [ "$n" = QERP_SAUVEGARDES ] && [ -n "$v" ]; then case "$v" in *..*) v="";; esac; [ -d "$v" ] || { mv reglages.avant reglages.env; stop "Ce dossier n'existe pas sur le serveur : $(champ "$n")"; }; fi
    if [ "$n" = QERP_FUSEAU ] && [ -n "$v" ] && [ -d /usr/share/zoneinfo ] && [ ! -f "/usr/share/zoneinfo/$v" ]; then mv reglages.avant reglages.env; stop "Fuseau horaire inconnu : $v"; fi
    poser "$n" "$v"; change=oui
  done <<< "$REGLAGES_ECRAN"
  if fichier keytab; then install -m 600 "$D/keytab" secrets/qerp.keytab; poser QERP_IDENTITY_KERBEROS_KEYTAB /app/secrets/qerp.keytab; change=oui; fichiers=oui; fi
  if fichier autorite; then
    openssl x509 -in "$D/autorite" -noout 2>/dev/null || { mv reglages.avant reglages.env; remettre secrets; stop "Ce fichier n'est pas un certificat PEM."; }
    install -m 600 "$D/autorite" secrets/autorite-interne.pem; poser QERP_IDENTITY_SSO_CA_FILE /app/secrets/autorite-interne.pem; change=oui; fichiers=oui
  fi
  [ "$change" = oui ] || { dire "Rien n'a changé."; return; }
  [ "$fichiers" = non ] || dc stop api # relus au démarrage seulement
  if ! (demarrer); then
    dire "QERP refuse ces réglages : les anciens sont remis."; mv reglages.avant reglages.env; remettre secrets; [ "$fichiers" = non ] || dc stop api; demarrer; exit 1
  fi
  rm -rf reglages.avant secrets.avant; dire "Réglages enregistrés."
}

demande() { # dossier de la demande, déjà hors de portée de la page
  D="$1"; local a; a="$(champ action)"
  case "$a" in
    installer)
      local adresse; adresse="$(nom_adresse "$(champ adresse)")"
      if [ "$(champ essai)" = oui ]; then installer --adresse "$adresse" --certificat-essai
      else [ ! -f reglages.env ] || stop "QERP est déjà installé."; poser_certificat "$adresse"; installer --adresse "$adresse"; fi;;
    certificat) installe; poser_certificat "$(reglage QERP_ADRESSE)"; ! en_marche || dc exec -T web nginx -s reload; dire "Certificat en place.";;
    messagerie)
      installe; local u m; u="$(champ compte)"; m="$(champ motdepasse)"
      # Le mot de passe enregistré ne part que vers le serveur pour lequel il a été donné.
      if [ -z "$m" ] && [ -n "$u" ]; then
        [ "$u|$(champ serveur)|$(champ port)" = "$(reglage QERP_SMTP_USERNAME)|$(reglage QERP_SMTP_HOST)|$(reglage QERP_SMTP_PORT)" ] || stop "Serveur ou compte changé : saisir aussi le mot de passe."
        m="$(reglage QERP_SMTP_PASSWORD)"
      fi
      { printf '%s\n%s\n%s\n' "$(champ serveur)" "$(champ port)" "$u"; [ -z "$u" ] || printf '%s\n' "$m"; printf '%s\n%s\n' "$(champ expediteur)" "$(champ essai)"; } | messagerie;;
    reglages) installe; reglages_ecran;;
    demarrer) demarrer; dire "QERP est démarré.";;
    arreter) installe; dc down; dire "QERP est arrêté. Les données restent.";;
    controler) controler;;
    sauvegarder) local m; m="$(champ motif)"; [[ "$m" =~ ^[A-Za-z0-9_-]{0,40}$ ]] || stop "Motif : lettres, chiffres et tirets."; sauvegarder "$m";;
    restaurer) local s; s="$(champ sauvegarde)"; [[ "$s" =~ ^[a-z]+/[A-Za-z0-9._-]+\.dump$ ]] || stop "Sauvegarde refusée."; restaurer "$s" --oui;;
    journaux) local s; s="$(champ service)"; case "$s" in api|web|postgres|gotenberg|sauvegarde) installe; dc logs --no-color --tail 300 "$s";; *) stop "Service inconnu.";; esac;;
    *) stop "Action refusée.";;
  esac
}

agent() { # boucle : un seul à la fois
  mkdir -p console/{prive,demandes,etat,traitement}; exec 9> console/verrou; flock -n 9 || stop "L'agent tourne déjà."
  rm -rf console/traitement/*; local dernier=0 p id code t
  while :; do
    for p in console/demandes/*/pret; do
      [ -e "$p" ] || continue
      id="$(basename "$(dirname "$p")")"; [[ "$id" =~ ^[0-9a-f]{32}$ ]] || { rm -rf "console/demandes/$id"; continue; }
      # Rien de ce que la page a écrit n'est suivi comme un lien, et seule une copie, qu'elle ne peut plus changer, est lue.
      t="console/traitement/$id"; code=0; mv -T "console/demandes/$id" "$t.recu"; : > "console/etat/$id.journal"; chmod 644 "console/etat/$id.journal"
      if [ -d "$t.recu" ] && [ ! -L "$t.recu" ] && [ -z "$(find "$t.recu" -mindepth 1 ! -type f)" ] && [ "$(du -sk "$t.recu" | cut -f1)" -le 1200 ] \
        && timeout 10 cp -r --no-dereference --no-preserve=all "$t.recu" "$t" && [ -z "$(find "$t" -mindepth 1 ! -type f)" ]; then
        bash ./qerp.sh _demande "$t" > "console/etat/$id.journal" 2>&1 9>&- < /dev/null || code=$?
      else echo "Demande refusée." > "console/etat/$id.journal"; code=1; rm -rf "$t"; mkdir "$t"; fi
      printf '%s  %s  %s  %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$(head -c 20 "console/traitement/$id/action" 2>/dev/null | tr -dc 'a-z')" "$(head -c 45 "console/traitement/$id/origine" 2>/dev/null | tr -dc '0-9a-fA-F.:')" "$([ "$code" = 0 ] && echo réussi || echo échec)" >> console/historique.log
      rm -rf "$t" "$t.recu"; ecrire_etat; echo "$code" > "console/etat/.$id"; chmod 644 "console/etat/.$id"; mv "console/etat/.$id" "console/etat/$id.fin"; dernier="$(date +%s)"
    done
    if [ $(( $(date +%s) - dernier )) -ge 15 ]; then
      ecrire_etat; dernier="$(date +%s)"; find console/etat -name '*.journal' -mmin +120 -delete; find console/etat -name '*.fin' -mmin +120 -delete
      find console/demandes -mindepth 1 -maxdepth 1 -mmin +60 -exec rm -rf {} +
    fi
    sleep 1
  done
}

console() { # [--nouveau-code | --arreter]
  prerequis
  if [ "${1:-}" = --arreter ]; then
    cconsole down; ! command -v systemctl > /dev/null || systemctl disable --now qerp-console.service 2>/dev/null || true; dire "Console fermée. Pour la rouvrir : ./qerp.sh console"; return
  fi
  images; cconsole down 2>/dev/null || true; mkdir -p console/{prive,demandes,etat,traitement}; chmod 700 console; chmod 755 console/etat
  [ "${1:-}" != --nouveau-code ] || rm -rf console/prive; mkdir -p console/prive
  if [ ! -f console/prive/compte.json ]; then
    local code; code="$(tr -dc 'A-HJ-NP-Z2-9' < /dev/urandom | head -c 12 || true)"; rm -rf console/prive/code; printf '%s' "$code" | sha256sum | cut -d' ' -f1 > console/prive/code
  fi
  if [ ! -f console/etat/tls.key ]; then
    local noms; noms="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9.]+$' | sed 's/^/IP:/' | paste -sd, - || true)"
    openssl req -x509 -newkey rsa:2048 -nodes -days 825 -subj "/CN=Console QERP" -addext "subjectAltName=DNS:$(hostname),DNS:localhost${noms:+,$noms}" -keyout console/etat/tls.key -out console/etat/tls.crt 2>/dev/null
  fi
  chown -R 10001:10001 console/prive console/demandes; chown 10001 console/etat/tls.key console/etat/tls.crt
  cconsole up -d --force-recreate
  if command -v systemctl > /dev/null && [ -d /run/systemd/system ]; then
    printf '[Unit]\nDescription=Console du serveur QERP\nAfter=docker.service\nRequires=docker.service\n[Service]\nExecStart=/usr/bin/env bash "%s/qerp.sh" agent\nRestart=always\nRestartSec=5\nUMask=0077\n[Install]\nWantedBy=multi-user.target\n' "$PWD" > /etc/systemd/system/qerp-console.service
    chmod 644 /etc/systemd/system/qerp-console.service; systemctl daemon-reload; systemctl enable --quiet qerp-console.service; systemctl restart qerp-console.service
  else
    nohup setsid bash ./qerp.sh agent > console/agent.log 2>&1 < /dev/null &
  fi
  local ip; ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  dire "" "Ouvrir dans un navigateur : https://${ip:-adresse-du-serveur}:${QERP_CONSOLE_PORT:-8443}" \
    "Le navigateur avertit que le certificat est inconnu : c'est normal ici, continuer vers le site."
  [ -z "${code:-}" ] || dire "" "Code de première ouverture : ${code:0:4}-${code:4:4}-${code:8:4}" "Il ne sert qu'une fois, pour choisir le mot de passe de la console."
}

# Installation et configuration

Équivalent utilisateur de la [source anglaise](../guides/installation-configuration.md),
version `0.1.0-rc.1`. AEE est un kit local, sans téléchargement automatique, serveur
ni installation globale. Python 3.11+ suffit ; Node.js 22+ concerne le moteur
programmatique. macOS arm64 a été testé ; Linux est prévu dans la CI, Windows reste
théorique. Voir la [matrice](../compatibility.md).

Depuis une copie source relue, pour un projet nouveau ou existant :

```sh
python3 scripts/aee.py install --project ../demo --dry-run
python3 scripts/aee.py install --project ../demo --interactive
python3 scripts/aee.py validate --project ../demo
python3 scripts/aee.py status --project ../demo
```

Sans `--interactive`, les valeurs sont : mode `direct`, harness `both`, méthodologie
`none`, options désactivées. `--config demande.json` accepte exactement :

```json
{
  "schemaVersion": 1,
  "mode": "direct",
  "harness": "both",
  "methodology": "none",
  "telemetry": false,
  "rtk": false,
  "contextMode": false
}
```

Modes : `direct`, `native`, `programmatic`. Harness : `codex`, `claude-code`, `both`.
Méthodologie : `none` ou `aidd`. Les trois options sont des booléens ; elles consignent
une intention sans activer de dépendance, hook, permission ou serveur. AIDD est
externe et facultatif. Les modèles et efforts restent choisis par le propriétaire.

Le kit complet est copié dans `.aee/kit/`, avec configuration, manifeste de versions
et empreintes SHA-256, et historique privé. `.aee/.gitignore` ignore tout le contenu ;
ne pas forcer son ajout à Git. Les instructions AGENTS.md et CLAUDE.md, hooks,
permissions, réglages natifs et `.gitignore` racine restent intacts. Fournir directement
un contrat du kit à la mission ou ajouter manuellement une référence relue aux
instructions existantes. Ne pas remplacer les instructions du projet par celles d'AEE.

Un `.aee` non géré, un fichier géré modifié ou une collision bloque l'opération.
Conserver l'existant, sauvegarder les modifications puis restaurer les octets relus,
ou choisir un autre projet ; aucune option de remplacement forcé n'existe.
Lire les [opérations](operations.md) avant mise à jour ou suppression.

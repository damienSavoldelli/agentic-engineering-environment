# Installation et configuration

Équivalent utilisateur de la [source anglaise](../guides/installation-configuration.md),
version `0.1.0-rc.1`. AEE est un kit local, sans téléchargement automatique, serveur
ni installation globale implicite. Node.js 22+ est le seul runtime requis par les commandes
canoniques, installation et configuration comprises (INT-09E.3.2) ; Python 3.11+ ne sert qu'aux
formes historiques facultatives `python3 aee …` et aux contrôles mainteneurs. Périmètre de la release candidate : macOS arm64 ; Linux est configuré en CI sans qualification,
Windows n'est pas pris en charge. Voir la [matrice](../compatibility.md#release-candidate-support-scope-int-09e7).

**Programme et lanceur stable.** Aucune release publique n'est encore publiée : l'archive
`aee-<VERSION>.tar.gz` (profil user) et son `SHA256SUMS` se construisent depuis une copie source relue
(étape mainteneur : Python 3.11+ et git, `python3 scripts/build-archive.py build --out ../aee-dist`),
puis se copient sur la machine cible. L'archive est reproductible (même arbre, mêmes octets ; date =
celle du commit de release, ou `SOURCE_DATE_EPOCH` enregistré avec la release candidate pour retrouver
exactement les sommes publiées) ; `--profile source` produit l'arbre source complet
(`aee-<VERSION>-source.tar.gz`). La [SBOM](../../distribution/sbom.cdx.json), incluse dans les deux
archives, liste les prérequis installés séparément et les intégrations externes facultatives ; aucun
code tiers n'est embarqué. Plateformes qualifiées : macOS (Darwin arm64) avec Node.js
22.14.0 ; Linux configuré en CI sans qualification ; Windows non pris en charge. Statusline Claude :
installer d'abord les ressources du harness (`aee harness install claude-code --root <répertoire
absolu>`), puis l'activer ; le script enregistré est celui du kit du harness, indépendant des versions
du programme. Après `shasum -a 256 -c SHA256SUMS`, l'extraire dans un
répertoire à soi (`tar -xzf aee-<VERSION>.tar.gz -C "$HOME/.local/share/aee"`) puis créer un lien
vers son lanceur dans un répertoire déjà présent dans le `PATH`
(`ln -sfn "$HOME/.local/share/aee/aee-<VERSION>/bin/aee" "$HOME/.local/bin/aee"`) ; AEE ne modifie
jamais la configuration du shell. `aee --version --json` indique la version et `data.kit.root`.
Mise à jour : extraire la nouvelle version à côté et repointer le lien ; retour arrière : repointer
vers la précédente ; suppression : supprimer le lien, puis le répertoire de la version. Ces opérations ne touchent ni les ressources des harnesses, ni les projets, ni
la configuration ; ensuite, `aee project init --dry-run` signale `version-skew` pour un projet
installé par la version précédente et les changements de configuration ou d'intégration sont
refusés (code 4) jusqu'à `aee project update`, qui reste une opération séparée. Sans lanceur, `aee …` équivaut à `node <kit>/cli/aee.mjs …`.

Depuis une copie source relue, pour un projet nouveau ou existant :

```sh
mkdir -p ../demo
node cli/aee.mjs -C ../demo project init --dry-run
node cli/aee.mjs -C ../demo project init --yes
node cli/aee.mjs -C ../demo project validate
node cli/aee.mjs -C ../demo project status
```

Les valeurs par défaut sont : mode `direct`, harness `both`, méthodologie `none`, options
désactivées. Pour une autre sélection : `project init`, puis
`node cli/aee.mjs -C ../demo project update --config "$PWD/demande.json" --yes` (chemin absolu :
un chemin relatif est résolu depuis le répertoire `-C` ; forme historique
facultative : `python3 scripts/aee.py install --project ../demo --config demande.json` ou
`--interactive`). Le fichier exige les sept clés suivantes :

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

L'installation globale facultative (INT-06E) utilise un répertoire `.aee/` séparé sous une
racine explicite et **absolue** : `node cli/aee.mjs harness install codex|claude-code --root
<racine-absolue> --dry-run`, puis `--yes` (forme rc.1 du cycle de vie, sans Python :
`node scripts/lifecycle.mjs install --global-harness codex|claude-code --global-root <racine>` ;
forme historique facultative : `python3 scripts/aee.py` avec les mêmes options), sans `--project`. Aucun chemin personnel n'est
détecté automatiquement. Les réglages natifs restent intacts ; l'utilisation des
ressources exige une référence manuelle relue. `harness install` et la forme rc.1
`install|update` acceptent `--migrate-from <installation/.aee>` pour copier uniquement une sélection AEE
intacte, sans supprimer la source ni importer son historique ou ses données privées.
Toutes les mutations acceptent `--dry-run`, y compris dans les deux périmètres globaux.

La clé facultative `dependencies`, ou `node cli/aee.mjs -C ../demo integration prepare
paseo|effect|both` (forme rc.1 : `--dependencies none|paseo|effect|both`), prépare
uniquement un manifeste privé épinglé : `@getpaseo/client@0.22.4`, `effect@4.2.2`
et `@effect/sql-sqlite-node@4.2.2` selon la sélection. Aucun paquet n'est installé.
`node cli/aee.mjs doctor --node <exécutable> --sdk-root <répertoire>` vérifie les
métadonnées des paquets épinglés ; la sonde en lecture seule des capacités SQLite du Node
sélectionné est `node scripts/runtime-capabilities.mjs` (Node seul ; le `doctor` de la façade
historique l'utilise aussi), sans modifier Node globalement.
Node 22.14.0 ne fournit pas `sqlite.backup` ; le succès synthétique antérieur utilisait
22.22.0. Paseo reste désactivé et fail-closed. Le rollback restaure les manifestes et
la configuration AEE, jamais les paquets externes ou bases privées. Voir les
[commandes détaillées et limites](../guides/installation-configuration.md#optional-global-codex-and-claude-code-configuration).

INT-07C/D précise l'[adoption progressive Codex et Claude Code](../guides/native-adoption.md) :
référence native minimale, sélection locale explicite, activation, mise à jour,
rollback et diagnostic. Installation, configuration, activation et qualification
opérationnelle restent distinctes. La compatibilité opérationnelle Claude Code
n'est pas démontrée par l'installation isolée. Vérifier les blocages et la
disponibilité de télémétrie à l'entrée de mission, avant l'exploration large.

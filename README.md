# Ready4Tech — Guide de démarrage du hackathon

https://www.r4tcolisexpress.com/

## Starter Terraform

Le dossier [`infra`](./infra/), basé sur le [starter blue-octopus](https://github.com/damienaicheh/blue-octopus),
déploie le groupe `r4t-clxp`, une capacité Fabric F4, le workspace et la base
SQL **R4TColisExpress**. Le schéma et les données sont à charger séparément.

**Prérequis :** Terraform >= 1.8 et une connexion Azure CLI dans le tenant
de la capacité, avec les [autorisations Fabric](https://microsoft.github.io/terraform-provider-fabric/guides/auth_app_reg_user/) nécessaires.

Depuis la racine du dépôt :

```bash
terraform -chdir=infra init
terraform -chdir=infra validate
terraform -chdir=infra test
terraform -chdir=infra plan -out=fabric.tfplan
# Vérifier le plan avant de l'appliquer.
terraform -chdir=infra apply fabric.tfplan
terraform -chdir=infra output
```

Les tests sont simulés, sans création de ressources. **La capacité F4 est
facturée tant qu'elle est active.**

## Préparez le terrain. À vous de créer.

Bienvenue au hackathon Ready4Tech. Suivez ce parcours pour créer votre
environnement Microsoft Fabric et préparer les données du challenge.

**Votre parcours : Capacité → Workspace → SQL → Données**

## Sommaire

1. [Créer une capacité Fabric](#1-créer-une-capacité-fabric)
2. [Créer un workspace](#2-créer-un-workspace)
3. [Créer une base SQL](#3-créer-une-base-sql)
4. [Récupérer et préparer les données](#4-récupérer-et-préparer-les-données)

## Votre préparation

- [ ] Ma capacité Fabric est créée et active.
- [ ] Mon workspace est associé à la capacité Fabric.
- [ ] Ma base SQL est créée et accessible.
- [ ] Le schéma de données est chargé via le fichier r4tcolisexpress.dacpac.
- [ ] Les données camions et entrepots sont chargées via le fichier CamionsEntrepots.sql
- [ ] Les données colis B2B sont chargées via le fichier colisB2B.sql
- [ ] Les données colis B2C sont chargées via le fichier colisB2C.sql
- [ ] Les données colis C2C sont chargées via le fichier colisC2C.sql
- [ ] Les données colis grands sont chargées via le fichier colisGrands.sql
- [ ] Les données colis internationaux sont chargées via le fichier colisInternationaux.sql

Suivez les étapes dans l’ordre.

## 1. Créer une capacité Fabric

**Infrastructure · Azure**

La capacité fournit les ressources de calcul nécessaires à votre environnement
de hackathon.

1. Connectez-vous au [portail Azure](https://portal.azure.com/) avec le compte
   prévu pour le hackathon.
2. Recherchez **Microsoft Fabric**, puis lancez la création d’une capacité.
3. Sélectionnez l’abonnement et le groupe de ressources autorisés. Renseignez
   le nom de la capacité, la région, la taille et l’administrateur selon les
   consignes de l’organisation.
4. Vérifiez la configuration et le coût, puis créez la ressource. Attendez la
   fin du déploiement et vérifiez que la capacité est active.

> **Avant de créer la ressource**
>
> La taille de capacité F4 est suffisante.
> Prévoyez l’arrêt ou la suppression des ressources à la fin du hackathon.

**Résultat attendu :** votre capacité Fabric est créée et active.

## 2. Créer un workspace

**Espace d’équipe · Fabric**

Un espace dédié pour rassembler la base SQL et les éléments de votre équipe.

1. Ouvrez [Microsoft Fabric](https://app.fabric.microsoft.com/) .
2. Dans **Workspace**, sélectionnez **New Workspace** et
   donnez-lui un nom identifiable pour votre équipe.
3. Dans les options de licence ou les paramètres de l’espace, sélectionnez
   le type **Fabric** et la capacité Fabric créée à l’étape précédente, puis appliquez.
4. Accordez les accès nécessaires aux participants de l'équipe.

> **La capacité n’apparaît pas ?**
>
> Vérifiez qu’elle est active, que vous utilisez le bon annuaire et que son
> administrateur vous autorise à lui affecter un workspace.

**Résultat attendu :** votre workspace est associé à la capacité Fabric.

## 3. Créer une base SQL

**Stockage des données · SQL Database**

Créez une **base de données SQL dans Fabric**, directement dans votre nouveau
workspace.

**Avec Terraform :** après déploiement, ouvrir **R4TColisExpress** dans
l'éditeur SQL Fabric ou récupérer la connexion pour SSMS :

```bash
terraform -chdir=infra output -raw fabric_sql_connection_string
terraform -chdir=infra output -raw fabric_sql_database_name
```

Se connecter avec Microsoft Entra et le nom SQL retourné, qui peut différer
du nom d'affichage. Vérifier l'accès avec
`SELECT DB_NAME() AS database_name, 1 AS connection_ok;`.

Pour une création manuelle sans Terraform :

1. Dans le workspace, sélectionnez **New Item**.
2. Recherchez et sélectionnez **SQL database**. Ne choisissez pas un
   Warehouse ou un point de terminaison analytique SQL.
3. Renseignez le nom de la base selon les consignes du hackathon, puis
   sélectionnez **Create**.
4. Attendez la création, ouvrez la base et vérifiez que vous pouvez accéder
   à l’éditeur de requêtes.

> **Autorisations requises**
>
> Vous devez être Administrateur ou Membre du workspace.

[Consulter le guide Microsoft Learn](https://learn.microsoft.com/fr-fr/fabric/database/sql/create)

**Résultat attendu :** votre base SQL est créée et accessible.

## 4. Récupérer et préparer les données

**Les données du hackathon sont dans le fichier zip r4thackathonDataBootstrap.zip.**

1. Téléchargez l’archive ZIP sur votre ordinateur.

**Option A, pour comprendre les données**

3. Extrayez les fichiers, vous devez avoir un fichier r4tcolisexpress.dacpac qui contient le schéma de données et 6 fichiers .sql contenant les generateurs de données
4. Pour charger les données : dans votre workspace Fabric, sur la base de données SQL du point #3, cliquez sur **Open in** et sélectionnez **SQL Server Management Studio**
5. SSMS vous demande la validation de connexion à la base SQL de Fabric, validez.
6. Une fois votre base de donnée ouverte, cliquez droit sur le nom de la base et choisissez **Tasks** puis **Apply DACPAC**.
7. Dans le Wizard sélectionnez **Dacpac**, et sélectionnez le fichier dacpac contenu dans le zip téléchargé.

> Fichier dacpac
>
> Le format de fichier dacpac contient uniquement le schéma de la basse de données (ses tables et relations), c'est l'enveloppe de la base de données
> Le format de fichier sql contient lui des instruction SQL, dans notre cas ces instructions vont construire les données dans les tables créées via le dacpac.

7. Dans les options, cochez **Allow incompatible platform**, cliquez suivant.
8. Si vous avez les bonnes options, le plan est généré, vous pouvez voir l'ensemble des objets créés, cliquez sur **Execute**
9. Suivez la progression de l'initialisation de votre base de données.

**Résultat attendu :** les tables et relations sont créées.

10. Une fois le schéma injecté, créez les données des entrepots et camions, allez dans **File** sélectionnez **Open** puis **File**, sélectionnez le fichier 1EntrepotsCamions.sql
12. Si vous voulez comprendre ce fichier utilisez Copilot, puis executez le en cliquant sur **Execute**

**Résultat attendu :** 6 entrepots et 22 camions crées.

13. Recommencez avec le fichier 2ColisB2B.sql
    
**Résultat attendu :** 50 expéditeurs, 1000 colis, 2933 événements crées.

14. Recommencez avec le fichier 3ColisB2C.sql
    
**Résultat attendu :** 1000 colis, 2933 événements crées.

15. Recommencez avec le fichier 4ColisC2C.sql
    
**Résultat attendu :** 1000 colis, 2933 événements, 1000 expediteurs crées.

16. Recommencez avec le fichier 5ColisGrands.sql
    
**Résultat attendu :** 200 colis, 517 événements crées.

17. Recommencez avec le fichier 6ColisInternationaux.sql
    
**Résultat attendu :** 100 colis, 256 événements crées


**Option B, pour aller vite**

3. Extrayez les fichiers, vous devez avoir un fichier r4tcolisexpress.bacpac qui contient le schéma de données et les données
4. Dans votre workspace Fabric, sur la base de données SQL du point #3, cliquez sur **Open in** et sélectionnez **SQL Server Management Studio**
5. SSMS vous demande la validation de connexion à la base SQL de Fabric, validez.
6. Une fois votre base de donnée ouverte, cliquez droit sur le nom de la base et choisissez **Tasks** puis **Apply BACPAC**.
7. Dans le Wizard sélectionnez **Bacpac**, et sélectionnez le fichier bacpac contenu dans le zip téléchargé.

**Résultat attendu :** 3300 colis, 9572 événements

---

**Ready4Tech / Hackathon** — Construisez ensemble. Apprenez en faisant.

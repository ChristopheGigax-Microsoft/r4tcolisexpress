---
title: Ready4Tech hackathon getting started guide
description: Deploy the Fabric environment, prepare hackathon data and track local HVE usage.
---

Welcome to the Ready4Tech hackathon. Follow this guide to create your
Microsoft Fabric environment and prepare the challenge data.

For the React/Express Cockpit connected to the existing SQL database, see
[Démarrer le Cockpit R4T](./docs/cockpit-demarrage.md).
For the implemented features and the client-agent ecosystem, see the
[specifications and high-level architecture](./specs/README.md).
The priority demo connects parcel assignment, driver departure, stop
progress, delay reporting, a private delivery photo and public tracking.
The employee portal also offers postal-sector tour proposals with explicit
confirmation and local French speech for drivers. The client section is no
longer shown in the portal; public tracking APIs remain available.
The SQL scenario was exercised on Fabric and rolled back so the demo remains
available. Interactive employee sign-in and the five-second browser
measurement remain to be verified. See the
[progress and blocker report](./docs/cockpit-avancement-blocages.md).

For local tracking of HVE skill invocations, models and token usage without
GitHub reporting APIs, see [HVE FinOps tracking](./tools/hve-finops/README.md).

## Repository layout

* [`src`](./src/): npm workspace with [`frontend`](./src/frontend/),
  [`backend`](./src/backend/) (including [SQL scripts](./src/backend/sql/)),
  and shared [`contracts`](./src/contracts/)
* [`infra`](./infra/): Fabric Terraform and [Docker files](./infra/docker/)
* [`references/hackathon`](./references/hackathon/): participant brief,
  documents, bootstrap data, and applications supplied for the hackathon
* [`docs`](./docs/), [`specs`](./specs/) and [`tools`](./tools/): guides,
  product specifications and local tooling

Run npm commands from `src` or use `npm --prefix src` from the repository root.
Use [Compose](./compose.yaml) from the root, alongside `.env`.

## Step 1: Deploy the environment

- [Option 1: Deploy with Terraform](#option-1-deploy-with-terraform)
- [Option 2: Deploy manually via the Azure and Fabric portals](#option-2-deploy-manually-via-the-azure-and-fabric-portals)

Choose one deployment method. Once your environment is ready, continue to
[Configure participant access](#step-2-configure-participant-access).

The Fabric capacity is billed while active. Plan to pause or delete it at the
end of the hackathon.

### Option 1: Deploy with Terraform

The [`infra`](./infra/) folder deploys a dynamically named resource group
(default prefix: `rg-dev-swc-r4t-clxp-`), an F4 Fabric capacity, the workspace,
and the **R4TColisExpress** SQL database. The schema and data must be loaded
separately.

**Prerequisites:**

- Terraform >= 1.8 and < 2.0.
- An Azure CLI session signed in to the capacity's tenant, with the required
  [Fabric permissions](https://microsoft.github.io/terraform-provider-fabric/guides/auth_app_reg_user/).
- A user with **Contributor** role and **User Access Administrator** role on the target subscription.
- The **Microsoft.Fabric** resource provider already registered in the target
  subscription. This Terraform configuration does not register providers
  automatically; ask a subscription administrator to register it if needed.

Azure RBAC permissions are separate from Fabric workspace roles: being a workspace **Admin** alone does not authorize creating Azure resources. See the
[Fabric capacity prerequisites](https://learn.microsoft.com/en-us/fabric/enterprise/buy-capacity#prerequisites).

Select the target subscription in Azure CLI before running the commands below.

From the repository root:

```bash
export TF_VAR_subscription_id="$(az account show --query id --output tsv)"
terraform -chdir=infra init
terraform -chdir=infra plan -out plan.out
terraform -chdir=infra apply plan.out
```

The capacity, workspace, and SQL database are now created. Skip the manual
deployment steps and continue to [Configure participant access](#step-2-configure-participant-access).

### Option 2: Deploy manually via the Azure and Fabric portals

Create the capacity in Azure, then create the workspace and SQL database in
Fabric.

1. [Create a Fabric capacity](#1-create-a-fabric-capacity)
2. [Create a workspace](#2-create-a-workspace)
3. [Create a SQL database](#3-create-a-sql-database)

Follow the steps in order.

#### 1. Create a Fabric capacity

**Infrastructure · Azure**

The capacity provides the compute resources required for your hackathon
environment.

1. Sign in to the [Azure portal](https://portal.azure.com/) with the account
   provided for the hackathon.
2. Search for **Microsoft Fabric**, then start creating a capacity.
3. Select the authorized subscription and resource group. Enter
   the capacity name, region, size, and administrator according to the
   organizers' instructions.
4. Review the configuration and cost, then create the resource. Wait for
   deployment to complete and check that the capacity is active.

> **Before creating the resource**
>
> An F4 capacity is sufficient.
> Plan to stop or delete the resources at the end of the hackathon.

**Expected result:** your Fabric capacity is created and active.

#### 2. Create a workspace

**Team workspace · Fabric**

A dedicated space to bring together your team's SQL database and items.

1. Open [Microsoft Fabric](https://app.fabric.microsoft.com/).
2. Under **Workspace**, select **New Workspace** and
   name it **R4TColisExpress**, matching the Terraform deployment.
3. In the licensing options or workspace settings, select
   the **Fabric** type and the Fabric capacity created in the previous step, then apply.

> **Capacity not showing up?**
>
> Check that it is active, that you are using the correct directory, and that its
> administrator allows you to assign a workspace to it.

**Expected result:** your workspace is assigned to the Fabric capacity.

#### 3. Create a SQL database

**Data storage · SQL Database**

Create a **SQL database in Fabric**, directly in your new
workspace.

1. In the workspace, select **New Item**.
2. Search for and select **SQL database**. Do not select a
   Warehouse or a SQL analytics endpoint.
3. Enter the database name according to the hackathon instructions, then
   select **Create**.
4. Wait for creation to complete, open the database, and check that you can access
   the query editor.

> **Required permissions**
>
> You must be a workspace Admin or Member.

[Read the Microsoft Learn guide](https://learn.microsoft.com/en-us/fabric/database/sql/create)

**Expected result:** your SQL database is created and accessible.

## Step 2: Configure participant access

Complete this step after either Terraform or manual deployment.

### Assign the workspace role

An existing workspace **Admin** must perform these steps to assign the
**Admin** role to the team.

1. In the [Microsoft Fabric portal](https://app.fabric.microsoft.com/), open the    **R4TColisExpress** workspace.
2. Select **Manage access** in the top-right command bar.
3. Select **Add people or groups**, enter your team's Microsoft Entra group name.
4. In the role dropdown, select **Admin**, then select **Add**.
5. Check that the group is listed as **Admin**. Ask participants to sign out of
   Fabric and sign back in for the permission change to take effect.

**Expected result:** participants can access the workspace and SQL database for their tasks.

## Step 3: Download and prepare the data

This section applies to both Terraform and manual deployments. Use the existing
SQL database; do not create another one.

**Prerequisites:** install a version of [SQL Server Management Studio (SSMS)
that includes the Apply bacpac/dacpac (Preview) wizard](https://learn.microsoft.com/en-us/ssms/apply-dacpac-bacpac) and use an account with permission to deploy the schema and load data.

### Connect to the database

1. Download [r4tHackathonDataBootstrap_v2.6.zip](./references/hackathon/r4tHackathonDataBootstrap_v2.6.zip)
   and extract its contents.
2. In your Fabric workspace, select your SQL database, click **Open in**, and select **SSMS (SQL Server Management Studio)**:
   ![Open in SSMS](./docs/images/open-in-ssms.png)
3. Connect using Microsoft Entra authentication and the SQL connection details
   shown in Fabric. A sign in popup will appear; complete the authentication process.
4. Verify access by running
   `SELECT DB_NAME() AS database_name, 1 AS connection_ok;`

   ![Verify connection](./docs/images/verify-connection.png)
   **Expected result:** the query returns the database name and confirms the connection is successful with a value of 1.

### Import the schema and data in one step

Use `r4tColisExpressDB20261214.bacpac` from the extracted archive to import both the schema
and data without running the generators.

**The target database must be empty, with no user-defined objects.**

1. In SSMS, right-click your empty database and select
   **Tasks → Apply bacpac/dacpac (Preview)**.
   ![Apply bacpac](./docs/images/apply-bacpac.png)
2. Select **Bacpac**, browse to `r4tColisExpressDB20261214.bacpac`, and select **Next**.
   If **Bacpac** is disabled, check that the database contains no user-defined
   objects.
3. Leave the default options settings as is and select **Next**.
4. Review the tables and data to import, select **Execute**, and wait for the
   import to complete successfully.
5. Verify that the import was successful by checking the tables and data in your database.
You can run this query to see the different line items in your database:

```sql
DECLARE @sql nvarchar(max);

SELECT @sql = STRING_AGG(
    CAST(
        N'SELECT * FROM '
        + QUOTENAME(s.name) + N'.' + QUOTENAME(t.name) + N';'
        AS nvarchar(max)
    ),
    NCHAR(10)
)
FROM sys.tables AS t
JOIN sys.schemas AS s ON s.schema_id = t.schema_id
WHERE t.is_ms_shipped = 0;

EXEC sys.sp_executesql @sql;
```

You should see something like this:

![Database line items](./docs/images/database-line-items.png)

The total of parcels and events should match the expected counts: 4,302 parcels and 14,776 events.

Verify the counts by running the following query:
```sql
SELECT N'Colis' AS Element, COUNT(*) AS Nombre
FROM dbo.Colis
UNION ALL
SELECT N'Evenements', COUNT(*)
FROM dbo.HistoriqueColis;
```

The dacpac contains the schema definition for the database and the *.sql files can be used to understand the data structure and relationships within the database.

## Step 4: Completion checklist

- [ ] My Fabric capacity is created and active.
- [ ] My workspace is assigned to the Fabric capacity.
- [ ] My SQL database is created and accessible.
- [ ] My team members have the workspace and SQL database access they need.
- [ ] The schema and data are loaded.
- [ ] My database contains 4,302 parcels and 14,776 events.

## Step 5: Next steps

Visit the [Ready4Tech hackathon client website](https://www.r4tcolisexpress.com/) to get started.

Follow the instructions provided in the challenge brief.

---

**Ready4Tech / Hackathon** — Build together. Learn by doing.


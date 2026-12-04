# Ready4Tech — Hackathon Getting Started Guide

Welcome to the Ready4Tech hackathon. Follow this guide to create your
Microsoft Fabric environment and prepare the challenge data.

## Deploy the environment

- [Option 1: Deploy with Terraform](#option-1-deploy-with-terraform)
- [Option 2: Deploy manually via the Azure and Fabric portals](#option-2-deploy-manually-via-the-azure-and-fabric-portals)

Choose one deployment method. Once your environment is ready, continue to
[Configure participant access](#configure-participant-access).

The Fabric capacity is billed while active. Plan to pause or delete it at the
end of the hackathon.

### Option 1: Deploy with Terraform

The [`infra`](./infra/) folder deploys a dynamically named resource group
(default prefix: `rg-dev-swc-r4t-clxp-`), an F4 Fabric capacity, the workspace,
and the **R4TColisExpress** SQL database. The schema and data must be loaded
separately.

**Prerequisites:** Terraform >= 1.8 and < 2.0, and an Azure CLI session signed in
to the capacity's tenant, with the required [Fabric permissions](https://microsoft.github.io/terraform-provider-fabric/guides/auth_app_reg_user/).
Select the target subscription in Azure CLI before running the commands below.

From the repository root:

```bash
export TF_VAR_subscription_id="$(az account show --query id --output tsv)"
terraform -chdir=infra init
terraform -chdir=infra plan -out plan.out
terraform -chdir=infra apply plan.out
```

The capacity, workspace, and SQL database are now created. Skip the manual
deployment steps and continue to [Configure participant access](#configure-participant-access).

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

## Configure participant access

Complete this step after either Terraform or manual deployment.

1. In Microsoft Fabric, open the **R4TColisExpress** workspace and select
   **Manage access**.
2. Add your team members and assign the workspace roles required for their tasks.
3. Ensure that participants who will load the schema and data also have the
   required SQL database permissions.

**Expected result:** participants can access the workspace and SQL database
with the permissions required for their tasks.

Continue to [Download and prepare the data](#download-and-prepare-the-data).

## Download and prepare the data

This section applies to both Terraform and manual deployments. Use the existing
SQL database; do not create another one.

**Prerequisites:** install a version of [SQL Server Management Studio (SSMS)
that includes the Apply bacpac/dacpac (Preview) wizard](https://learn.microsoft.com/en-us/ssms/apply-dacpac-bacpac)
and use an account with permission to deploy the schema and load data.

### Connect to the database

1. Download [r4thackathonDataBootstrap_v2.4.zip](./r4thackathonDataBootstrap_v2.4.zip)
   and extract its contents.
2. In your Fabric workspace, open your SQL database, click **Open in**, and select
   **SQL Server Management Studio**.
3. Connect using Microsoft Entra authentication and the SQL connection details
   shown in Fabric. Use the actual SQL database name, which may differ from its
   display name.
4. Verify access by running
   `SELECT DB_NAME() AS database_name, 1 AS connection_ok;`.

Choose **either Option A or Option B** below. Do not run both against the same
database.

### Option A: Explore the schema and data generators

Use the DACPAC to create the schema, then run the SQL scripts to generate the
data. You can use Copilot to understand each script before executing it.

1. In SSMS, right-click your database and select
   **Tasks → Apply bacpac/dacpac (Preview)**.
2. Select **Dacpac**, browse to `r4tColisExpress.dacpac` from the extracted
   archive, and select **Next**.
3. In the publish options, check **Allow incompatible platform**, then select
   **Next**.
4. Review the generated plan, select **Execute**, and wait for the deployment to
   complete successfully.

**Expected result:** the tables and relationships are created.

In SSMS, use **File → Open → File** to open each script below. Ensure that the
query targets your Fabric SQL database, then click **Execute**. Run the scripts
in the listed order and wait for each one to complete successfully before
continuing.

| Order | File | Expected result |
| --- | --- | --- |
| 1 | `1_Entrepots_Camions.sql` | 6 warehouses and 22 trucks |
| 2 | `2_ColisB2B.sql` | 50 senders, 1,000 parcels, and 2,933 events |
| 3 | `3_ColisB2C.sql` | 1,000 parcels and 2,933 events |
| 4 | `4_ColisC2C.sql` | 1,000 senders, 1,000 parcels, and 2,933 events |
| 5 | `5_ColisGros.sql` | 200 parcels and 517 events |
| 6 | `6_ColisExport.sql` | 100 parcels and 256 events |

### Option B: Import the schema and data in one step

Use `r4tColisExpress.bacpac` from the extracted archive to import both the schema
and data without running the generators.

**The target database must be empty, with no user-defined objects.** Do not apply
the DACPAC or run the SQL scripts first. If you already used Option A, do not
import the BACPAC into that database.

1. In SSMS, right-click your empty database and select
   **Tasks → Apply bacpac/dacpac (Preview)**.
2. Select **Bacpac**, browse to `r4tColisExpress.bacpac`, and select **Next**.
   If **Bacpac** is disabled, check that the database contains no user-defined
   objects.
3. Review the import options and select **Next**.
4. Review the tables and data to import, select **Execute**, and wait for the
   import to complete successfully.

**Expected result for either option:** 3,300 parcels and 9,572 events.

### Completion checklist

- [ ] My Fabric capacity is created and active.
- [ ] My workspace is assigned to the Fabric capacity.
- [ ] My SQL database is created and accessible.
- [ ] My team members have the workspace and SQL database access they need.
- [ ] The schema and data are loaded using either Option A or Option B.
- [ ] My database contains 3,300 parcels and 9,572 events.

## Next steps

Visit the [Ready4Tech hackathon client website](https://www.r4tcolisexpress.com/).

Follow the instructions provided in the challenge brief.

---

**Ready4Tech / Hackathon** — Build together. Learn by doing.


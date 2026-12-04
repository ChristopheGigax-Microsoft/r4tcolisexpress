# Ready4Tech — Hackathon Getting Started Guide

Welcome to the Ready4Tech hackathon. Follow this guide to create your
Microsoft Fabric environment and prepare the challenge data.

## Deploy the environments

- Option 1: Deploy the Terraform
- Option 2: Deploy manually via the Azure portal

Then whatever method you choose, upload your data to the environment manually.

### Option 1: Deploy the Terraform

The [`infra`](./infra/) folder deploys the `r4t-clxp` resource group, an F4 Fabric capacity, the workspace, and the **R4TColisExpress** SQL database. The schema and data must be loaded separately.

**Prerequisites:** Terraform >= 1.8 and an Azure CLI session signed in to the
capacity's tenant, with the required [Fabric permissions](https://microsoft.github.io/terraform-provider-fabric/guides/auth_app_reg_user/).

From the repository root:

```bash
terraform -chdir=infra init
terraform -chdir=infra plan -out plan.out
terraform -chdir=infra apply plan.out
```

### Option 2: Deploy manually via the Azure portal

**Your path: Capacity → Workspace → SQL → Data**

1. [Create a Fabric capacity](#1-create-a-fabric-capacity)
2. [Create a workspace](#2-create-a-workspace)
3. [Create a SQL database](#3-create-a-sql-database)

#### Preparation checklist

- [ ] My Fabric capacity is created and active.
- [ ] My workspace is assigned to the Fabric capacity.
- [ ] My SQL database is created and accessible.
- [ ] The data schema is loaded using the r4tcolisexpress.dacpac file.
- [ ] The truck and warehouse data is loaded using the CamionsEntrepots.sql file.
- [ ] The B2B parcel data is loaded using the colisB2B.sql file.
- [ ] The B2C parcel data is loaded using the colisB2C.sql file.
- [ ] The C2C parcel data is loaded using the colisC2C.sql file.
- [ ] The large parcel data is loaded using the colisGrands.sql file.
- [ ] The international parcel data is loaded using the colisInternationaux.sql file.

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
   give it a name that your team can easily identify.
3. In the licensing options or workspace settings, select
   the **Fabric** type and the Fabric capacity created in the previous step, then apply.
4. Grant the necessary access to your team members.

> **Capacity not showing up?**
>
> Check that it is active, that you are using the correct directory, and that its
> administrator allows you to assign a workspace to it.

**Expected result:** your workspace is assigned to the Fabric capacity.

#### 3. Create a SQL database

**Data storage · SQL Database**

Create a **SQL database in Fabric**, directly in your new
workspace.

Connect using Microsoft Entra and the returned SQL name, which may differ
from the display name. Verify access with
`SELECT DB_NAME() AS database_name, 1 AS connection_ok;`.

To create it manually without Terraform:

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

[Read the Microsoft Learn guide](https://learn.microsoft.com/fr-fr/fabric/database/sql/create)

**Expected result:** your SQL database is created and accessible.

### Download and prepare the data

Once you have used either option to create your Fabric environment, you can download and prepare the data.

**The hackathon data is in the r4thackathonDataBootstrap.zip archive.**

1. Download the ZIP archive to your computer.
2. Extract the files. You should have a r4tcolisexpress.dacpac file containing the data schema and 6 .sql files containing the data generators.
3. To load the data: in your Fabric workspace, on the SQL database from step 3, click **Open in** and select **SQL Server Management Studio**.
4. When SSMS prompts you to confirm the connection to the Fabric SQL database, confirm it.
5. Once your database is open, right-click the database name and choose **Tasks**, then **Apply DACPAC**.
6. In the wizard, select **Dacpac**, then select the dacpac file from the downloaded ZIP archive.

> DACPAC file
>
> The dacpac file format contains only the database schema (its tables and relationships): it defines the database structure.
> The sql file format contains SQL statements. In this case, these statements generate the data in the tables created using the dacpac.

7. In the options, check **Allow incompatible platform**, then click Next.
8. If the options are correct, the plan is generated and you can see all the objects to be created. Click **Execute**.
9. Monitor the progress of your database initialization.

**Expected result:** the tables and relationships are created.

10. Once the schema is loaded, create the warehouse and truck data. Go to **File**, select **Open**, then **File**, and select the 1EntrepotsCamions.sql file.
12. If you want to understand this file, use Copilot, then run it by clicking **Execute**.

**Expected result:** 6 warehouses and 22 trucks are created.

13. Repeat with the 2ColisB2B.sql file.
    
**Expected result:** 50 senders, 1000 parcels, and 2933 events are created.

14. Repeat with the 3ColisB2C.sql file.
    
**Expected result:** 1000 parcels and 2933 events are created.

15. Repeat with the 4ColisC2C.sql file.
    
**Expected result:** 1000 parcels, 2933 events, and 1000 senders are created.

16. Repeat with the 5ColisGrands.sql file.
    
**Expected result:** 200 parcels and 517 events are created.

17. Repeat with the 6ColisInternationaux.sql file.
    
**Expected result:** 100 parcels and 256 events are created.


### Next steps

The official website representing the Ready4Tech hackathon client: https://www.r4tcolisexpress.com/

Follow the instructions provided in the challenge brief.

---

**Ready4Tech / Hackathon** — Build together. Learn by doing.


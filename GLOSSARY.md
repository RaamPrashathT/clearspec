# clearspec

The words clearspec uses for its own parts, as the code, the CLI and the web app use them.

## Language

### Where work runs

**Device**:
One OS user on one computer that has signed in with `clearspec login`, and holds its own key. The web app calls it a **computer**. Older code and ids still say "connector".
_Avoid_: Machine, node, connector

**Environment**:
A saved place to work: an agent, a model and effort, and one **Folder** for each **Device**. A new **Chat** starts in the selected Environment on the selected Device.
_Avoid_: Workspace, profile, project

**Folder**:
The directory on one **Device** that an **Environment** points at, and where the agent works. If the Device reports it missing, no new **Chat** can start in it until another folder is chosen.
_Avoid_: Project dir, path

### Work

**Chat**:
A conversation in the sidebar. It holds one or more **Runs**, and its id is the id of its first Run.
_Avoid_: Thread, session

**Run**:
One stretch of an agent working on a message, from start until it finishes or is stopped. A follow-up message in a **Chat** starts a new Run in that Chat.
_Avoid_: Job, turn

## Sample (not clearspec)

The section below is a sample glossary from another product, Release Console. It shows the format only. It is not clearspec's language.

### Release Console

One place to build, deploy and watch the company's React apps. Each app lives in its own GitHub repo, Rush drives the builds, and the apps run on AWS EKS.

#### Language

##### What gets shipped

**App**:
One React application that lives in its own GitHub repo and is built and deployed as a unit.
_Avoid_: Project, service, repo (the repo is where an **App** lives, not the App itself)

**Workspace Repo**:
The single platform-owned repo that lists every **App** for Rush and records which **Pinned Ref** of each App to build.
_Avoid_: Monorepo, umbrella repo

**Pinned Ref**:
The branch or commit of an **App**'s repo that the **Workspace Repo** builds.
_Avoid_: Version, tag

**Rush Build**:
Rush compiling an **App**'s source code from the **Workspace Repo** into its output files (for example the `dist` folder).
_Avoid_: Build (on its own), compile

**Image Build**:
Packing an **App**'s **Rush Build** output and its runtime into a container image.
_Avoid_: Build (on its own), dockerize

**Run**:
One trip of changed **Apps** from source to running pods in one **Environment**: a shared **Rush Build**, then one **Lane** per App.
_Avoid_: Pipeline, job, build

**Lane**:
One **App**'s own part of a **Run**: its **Image Build**, push, **Approval** wait and deploy. A Lane can be retried on its own.
_Avoid_: Track, branch

##### Where it goes

**Environment**:
A named place that **Apps** are deployed to, such as dev or production, pointing at one EKS cluster and a namespace in it. **Release Managers** create, rename, edit and delete Environments in the UI; none are built in. Several Environments may share a cluster, or each can have its own.
_Avoid_: Stage, tier, cluster

**Deployment Unit**:
A group of one or more **Apps** that run together in one pod, each in its own container, with a number of copies and a URL per App. A new **App** gets a Deployment Unit of its own by default.
_Avoid_: Pod group, bundle, service

**Promotion**:
Moving an already-built **App** from one **Environment** to the next without rebuilding it.
_Avoid_: Copy, redeploy

**Branch-tracked Environment**:
An **Environment** that deploys whatever lands on a chosen branch of each **App**.

**Promoted Environment**:
An **Environment** that only receives builds through **Promotion** from one chosen earlier **Environment**.

**Approval**:
A sign-off a permitted person must give before a deploy to a protected **Environment** goes ahead.
_Avoid_: Gate, review

##### Who does what

**Role**:
One of four fixed permission levels: Viewer, Developer, **Release Manager**, Admin. People get a Role from their GitHub org team, and a manual per-person override wins over it.
_Avoid_: Permission group

**Release Manager**:
A person with the **Role** that lets them configure **Environments**, **Approval** rules and connected **Apps**.
_Avoid_: Ops

# Release Console

One place to build the team's React **Apps** with Rush and deploy them to EKS, with every step of a **Build** and **Deploy** visible in detail.

## Language

### What gets shipped

**App**:
One of the team's independent React single-page applications, each living in its own GitHub repository and producing static files.
_Avoid_: Project, repo, service

**Pod Group**:
A named set of **Apps** served together from the same pods; an **App** alone in its **Pod Group** gets its own pods.
_Avoid_: Bundle, shared pod

**Environment**:
A named stage that **Apps** are deployed to (for example Dev, QA, UAT, Prod), each backed by its own EKS cluster.
_Avoid_: Stage, namespace, cluster

**Environment Source**:
How an **Environment** gets new **Builds**: either it **tracks a branch** (a push to the mapped branch of an **App** builds and deploys it) or it is **promoted from** another **Environment** (it receives the exact **Artifact** already running there).
_Avoid_: Trigger, pipeline stage

**Branch Mapping**:
The per-**App** choice of which git branch feeds a branch-tracking **Environment** (for example react-7's `dev` branch → Dev).

**Promotion**:
A **Deploy** that moves an **Artifact** already running in one **Environment** into the next one, without rebuilding.
_Avoid_: Copy, re-deploy

**Approval Rule**:
The per-**Environment** setting saying whether a **Deploy** there goes ahead automatically or waits for a **Release Manager**.

**Hub Repo**:
The one git repository that defines everything the hub manages (the **Apps**, **Pod Groups**, **Environments**, **Branch Mappings**, **Approval Rules** and each **App**'s **Runtime Config**) and holds the **Workspace** setup and build workflows.
_Avoid_: Config repo, main repo, monorepo

**Workspace**:
The long-lived Rush workspace that holds checkouts of every **App** so they can be installed and built with one tool.
_Avoid_: Monorepo

**Runtime Config**:
The settings an **App** reads when it starts in an **Environment** (such as its API URL), kept per **App** per **Environment** so one **Artifact** runs anywhere.
_Avoid_: Env vars, build config

**Tools Cluster**:
The EKS cluster, separate from every **Environment**, where the hub itself runs and from which it deploys.
_Avoid_: Hub cluster, management cluster

### Doing the work

**Build**:
One run that turns an **App**'s source at a specific commit into a deployable artifact, shown step by step.
_Avoid_: Job, pipeline, CI run

**Artifact**:
The immutable output of one **Build**: a versioned container image of an **App** (or **Pod Group**) that can be deployed to any **Environment** unchanged.
_Avoid_: Bundle, dist

**Deploy**:
One run that puts the result of a **Build** live in EKS.
_Avoid_: Release, rollout, push

### People

**Developer**:
An engineer who works on one or more **Apps** and starts **Builds** and **Deploys**.

**Release Manager**:
A person who oversees what goes live and approves **Deploys** that need sign-off.
_Avoid_: Approver, lead

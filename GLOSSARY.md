# twake-teams-connect

The bridge that lets people who moved to Twake Chat keep their Teams chats with partners in other Microsoft 365 tenants.

## People

**Internal user**:
A member of the sponsor's organization who chats from Twake Chat and keeps a licensed Teams account in the home tenant. French: collaborateur.
_Avoid_: employee, local user

**Partner**:
A Teams user from another Microsoft 365 tenant, reached through Teams external access, who keeps using Teams. French: partenaire.
_Avoid_: external user, guest, federated user

**Sponsor**:
The organization that owns the need and receives the Go / No-Go. Its Microsoft 365 tenant becomes the home tenant in production. French: commanditaire.
_Avoid_: client, customer

**Bridge admin**:
The person who runs the bridge for the sponsor and keeps the allowlist.
_Avoid_: administrator, operator

**Tenant admin**:
The administrator of a Microsoft 365 tenant, who grants the consent the bridge needs in the home tenant and decides which tenants Teams external access reaches.
_Avoid_: admin, global admin

## Tenants

**Home tenant**:
The Microsoft 365 tenant of the internal users.
_Avoid_: own tenant, internal tenant

**Partner tenant**:
A Microsoft 365 tenant of one or more partners, independent of the home tenant.
_Avoid_: external tenant, federated tenant

**Test tenant**:
Linagora's Microsoft 365 tenant that stands in for the home tenant during the proof of concept.

## Bridging

**Link**:
The consented association between an internal user's Matrix account and their Teams account, through which the bridge acts on Teams in their name. French: liaison.
_Avoid_: puppet, login, binding

**Allowlist**:
The pairs of a Matrix account and the one Teams account it may link, kept by the bridge admin. French: liste d'autorisation.
_Avoid_: whitelist, ACL

**Ghost**:
A Matrix user owned by the bridge that stands in Twake Chat for one Teams user without a link. French: fantôme.
_Avoid_: puppet, virtual user, bridged user

**Portal room**:
The Matrix room that mirrors one Teams chat.
_Avoid_: bridged room, mirror room

**Teams chat**:
A 1:1 or group chat in Teams. Channels and meeting chats are not Teams chats here.
_Avoid_: conversation, channel

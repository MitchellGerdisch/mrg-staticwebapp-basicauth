# mrg-staticwebapp-basicauth

Example Pulumi program (TypeScript) that creates an Azure Static Web App with basic
auth (password protection) using the `azure-native` provider and Pulumi resource hooks.

## Why hooks

`azure-native` has no resource for `Microsoft.Web/staticSites/basicAuth`, and the classic
`azure.appservice.StaticWebApp` fails validation when `ignoreChanges` is used for
`repositoryUrl`/`repositoryBranch`/`repositoryToken` on a site with an externally managed
GitHub binding (see [pulumi/pulumi-azure#3708](https://github.com/pulumi/pulumi-azure/issues/3708)).

This program keeps the site in `azure-native` (where `ignoreChanges` on the repository
properties works) and sets basic auth from `afterCreate` and `afterUpdate` resource hooks
that call the ARM REST API (`PUT .../staticSites/{name}/basicAuth/default`).

## Layout

- `index.ts`: resource group, random password, static site, and hook wiring.
- `basicAuth.ts`: the hook, including how it authenticates to Azure Resource Manager.

## Configuration

| Key | Default | Description |
| --- | --- | --- |
| `azure-native:location` | `westus2` (dev stack) | A region that supports Static Web Apps. |
| `basicAuthVersion` | `1` | Bump to rotate the password. |

The dev stack imports the `cloud-access/azure-access` ESC environment for Azure OIDC
credentials. The hook reads the same `ARM_*` environment variables.

Read the generated password with `pulumi stack output basicAuthPasswordValue --show-secrets`.

## Behavior and limitations

- Basic auth requires the Standard plan.
- Hooks do not run during `pulumi preview`, so a preview does not show basic auth changes.
- Hooks run only when the static site is created or updated. Rotating the password
  changes the `basicAuthVersion` tag, which produces the update that triggers the hook.
- Drift is not detected. If basic auth is changed or removed outside Pulumi, nothing
  reports it until the site next updates. Bump `basicAuthVersion` to re-apply it.
- If the hook fails after the site was created or updated, the site is already recorded
  in state, so a plain re-run will not retry the hook. Bump `basicAuthVersion` to retry.
- The hook authenticates itself with `@azure/identity` (OIDC from the `ARM_*` variables,
  otherwise `DefaultAzureCredential`). It does not reuse the provider's credentials.
- No hook is needed on delete; the basic auth entry is removed with the site.
- Resource hooks are supported in Pulumi TypeScript, Python, Go and .NET, not YAML or Java.

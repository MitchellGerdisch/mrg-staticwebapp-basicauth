import * as pulumi from "@pulumi/pulumi";
import { ClientAssertionCredential, DefaultAzureCredential, TokenCredential } from "@azure/identity";

const armEndpoint = "https://management.azure.com";
const armScope = `${armEndpoint}/.default`;

// Version of the Microsoft.Web API that exposes staticSites/basicAuth.
const apiVersion = "2025-05-01";

/**
 * Builds the credential used to call Azure Resource Manager from inside a hook.
 *
 * Resource hooks run in the Pulumi program process, not in the azure-native
 * provider, so they cannot reuse the provider's authentication. This mirrors the
 * ways the provider is commonly authenticated:
 *  - OIDC, as set up by the Pulumi ESC `azure-login` integration (ARM_USE_OIDC,
 *    ARM_OIDC_TOKEN, ARM_CLIENT_ID, ARM_TENANT_ID).
 *  - Anything DefaultAzureCredential supports (service principal env vars,
 *    workload identity, managed identity, `az login`).
 */
function armCredential(): TokenCredential {
    const { ARM_USE_OIDC, ARM_OIDC_TOKEN, ARM_TENANT_ID, ARM_CLIENT_ID } = process.env;
    if (ARM_USE_OIDC === "true" && ARM_OIDC_TOKEN && ARM_TENANT_ID && ARM_CLIENT_ID) {
        return new ClientAssertionCredential(ARM_TENANT_ID, ARM_CLIENT_ID, async () => ARM_OIDC_TOKEN);
    }
    return new DefaultAzureCredential();
}

export interface BasicAuthHookArgs {
    /**
     * The basic auth password. A promise is used because the hook runs outside of
     * the Output system, so the caller resolves it from a (secret) Output.
     */
    password: Promise<string>;
    /** Which environments basic auth applies to, e.g. "AllEnvironments". */
    environments: string;
}

/**
 * Creates a resource hook that sets (or re-sets) the basic auth password on the
 * Static Web App that triggered it.
 *
 * azure-native has no resource for Microsoft.Web/staticSites/basicAuth, so the
 * hook calls the ARM REST API directly. Attach it as both `afterCreate` and
 * `afterUpdate` on the `web.StaticSite`. It is not needed on delete because the
 * basic auth entry is removed together with the site.
 *
 * Hooks do not run during preview unless `onDryRun` is set, which is what we
 * want: the password is not known until the update runs.
 */
export function basicAuthHook(name: string, args: BasicAuthHookArgs): pulumi.ResourceHook {
    return new pulumi.ResourceHook(name, async (hookArgs) => {
        if (!hookArgs.id) {
            throw new Error(`${name}: hook was invoked without a resource ID`);
        }

        const password = await args.password;
        const token = await armCredential().getToken(armScope);
        if (!token) {
            throw new Error(`${name}: could not acquire an Azure Resource Manager token`);
        }

        // hookArgs.id is the ARM ID of the static site; "default" is the only valid
        // basic auth entry name.
        const url = `${armEndpoint}${hookArgs.id}/basicAuth/default?api-version=${apiVersion}`;
        pulumi.log.info(`Setting basic auth on ${hookArgs.id}`);

        const response = await fetch(url, {
            method: "PUT",
            headers: {
                Authorization: `Bearer ${token.token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                properties: {
                    applicableEnvironmentsMode: args.environments,
                    password,
                    secretState: "Password",
                },
            }),
        });

        if (!response.ok) {
            const detail = (await response.text()).slice(0, 500);
            throw new Error(`${name}: PUT basicAuth failed with HTTP ${response.status}: ${detail}`);
        }
    });
}

import * as pulumi from "@pulumi/pulumi";
import * as random from "@pulumi/random";
import * as resources from "@pulumi/azure-native/resources";
import * as web from "@pulumi/azure-native/web";
import { basicAuthHook } from "./basicAuth";

const config = new pulumi.Config();

// Bump this value to rotate the basic auth password. It is also written to a tag
// on the static site so that rotation produces a diff on the site, which is what
// triggers the afterUpdate hook (hooks only fire on operations of their resource).
const basicAuthVersion = config.get("basicAuthVersion") ?? "1";

const resourceGroup = new resources.ResourceGroup("resourceGroup");

const basicAuthPassword = new random.RandomPassword("basicAuthPassword", {
    length: 32,
    special: false,
    keepers: { version: basicAuthVersion },
});

// Hooks run outside the Output system, so hand the password to the hook as a promise
// that resolves once the Output is known. It never resolves during preview, which is
// fine because hooks do not run then.
const password = new Promise<string>((resolve) => {
    basicAuthPassword.result.apply(resolve);
});

const setBasicAuth = basicAuthHook("setBasicAuth", {
    password,
    environments: "AllEnvironments",
});

// Basic auth requires the Standard plan.
const staticSite = new web.StaticSite("staticSite", {
    resourceGroupName: resourceGroup.name,
    sku: {
        name: "Standard",
        tier: "Standard",
    },
    stagingEnvironmentPolicy: web.StagingEnvironmentPolicy.Disabled,
    tags: {
        basicAuthVersion,
    },
}, {
    dependsOn: [basicAuthPassword],
    hooks: {
        afterCreate: [setBasicAuth],
        afterUpdate: [setBasicAuth],
    },
    // Azure/static-web-apps-deploy updates the GitHub binding outside IaC. Unlike the
    // classic azure provider, azure-native has no RequiredWith rule tying these three
    // properties together, so ignoring them works for new and existing sites alike.
    ignoreChanges: ["branch", "repositoryUrl", "repositoryToken"],
});

export const url = pulumi.interpolate`https://${staticSite.defaultHostname}`;
export const staticSiteName = staticSite.name;
export const basicAuthPasswordValue = pulumi.secret(basicAuthPassword.result);

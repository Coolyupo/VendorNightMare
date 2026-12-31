{{- /*
Service Catalog: operator notes. This partial renders nothing.

Adding a repository
  Create a cluster-scoped CatalogSource pointing at a classic HTTP(S) Helm repository (the URL that
  contains index.yaml; OCI registries are not supported):

    apiVersion: catalog.akuma.io/v1alpha1
    kind: CatalogSource
    metadata: {name: example}
    spec:
      displayName: Example charts
      url: https://charts.example.com/stable
      sourceType: helm-repo
      syncIntervalSeconds: 300

  Every index entry needs a SHA-256 digest. The controller publishes the latest 10 versions of
  each chart and keeps versions referenced by releases. It keeps prior results for a chart with
  sync errors, reports those errors in status.conditions, and continues syncing other charts.
  Limits: 5000 selected chart versions, 32 MiB index, 20 MiB per archive. HTTP proxies are not supported.
  README and default values live in CatalogChartDetail. Helm upgrade does not update crds/;
  apply the updated deploy/crds/ before upgrading an existing installation.

Private repositories
  1. In namespace akuma-credentials create a Secret with `username` and `password` (basic auth), or
     `token` (bearer).
  2. Allow the controller to read exactly that Secret when installing or upgrading this chart:
       --set 'catalog.authSecretNames={example-repo}'
  3. Set spec.authSecretRef: {namespace: akuma-credentials, name: example-repo}.
  Credentials are only sent to the origin (scheme, host, port) of spec.url.

Deploying and upgrading
  A CatalogRelease names one CatalogTemplate, which pins chart, version and digest. Nothing upgrades
  by itself: point spec.templateRef.name at another template to change versions. A release is
  rendered once per spec change, so manual edits to deployed objects are not reverted until then.
  spec.paused stops deployments; deleting a paused release still removes its objects.

Permissions
  Objects are applied as the namespace's ServiceAccount akuma-catalog-deployer. Charts are limited to
  namespaced objects in the release's own namespace that its `edit` RoleBinding allows, so charts
  containing CRDs, ClusterRoles, or (with the built-in `edit` role) Roles and RoleBindings fail.
  Tenant viewers cannot read CatalogReleases because spec.values may contain credentials.

Helm limitations (client-side `helm template`)
  Hooks are neither run nor applied, `lookup` returns nothing, and Capabilities.APIVersions holds
  Helm's built-in list. The controller needs a writable temporary directory (TMPDIR or /tmp).
*/ -}}

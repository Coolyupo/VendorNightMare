import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
export type Access = {
  group: string;
  resource: string;
  verb: string;
  namespace?: string;
  name?: string;
  subresource?: string;
};
export function matches(rule: any, a: Access) {
  const resource = [a.resource, a.subresource].filter(Boolean).join('/');
  return [a.group, '*'].some(v => rule.apiGroups?.includes(v)) && [resource, '*', ...(a.subresource ? ['*/' + a.subresource] : [])].some(v => rule.resources?.includes(v)) && [a.verb, '*'].some(v => rule.verbs?.includes(v)) && (!rule.resourceNames?.length || rule.resourceNames.includes(a.name));
}
export function useAllowed(a: Access) {
  const ns = a.namespace;
  const kind = ns ? 'SelfSubjectRulesReview' : 'SelfSubjectAccessReview';
  const q = useQuery({
    queryKey: ns ? ['rules', ns] : ['access', a],
    staleTime: 60000,
    queryFn: async () => (await api('/apis/authorization.k8s.io/v1/' + kind.toLowerCase() + 's', 'POST', {
      apiVersion: 'authorization.k8s.io/v1',
      kind,
      spec: ns ? {
        namespace: ns
      } : {
        resourceAttributes: a
      }
    })).status
  });
  return q.isError || q.data?.incomplete || Boolean(ns ? q.data?.resourceRules?.some((r: any) => matches(r, a)) : q.data?.allowed);
}
export function Can({
  access,
  children
}: {
  access: Access;
  children: React.ReactNode;
}) {
  return useAllowed(access) ? children : null;
}

export function reviewAccess(access: Access, signal?: AbortSignal) {
  return api('/apis/authorization.k8s.io/v1/selfsubjectaccessreviews', 'POST', {
    apiVersion: 'authorization.k8s.io/v1', kind: 'SelfSubjectAccessReview',
    spec: { resourceAttributes: access }
  }, {}, signal);
}

/** Cluster grants are shared across rows. Named and project grants are checked via namespace rules. */
export function useWorkloadAccess(access: Access, cluster: boolean, enabled = true) {
  const { namespace, name, ...general } = access;
  const wide = useQuery({
    queryKey: ['workload-access', general],
    enabled: enabled && (cluster || !namespace),
    staleTime: 60_000,
    queryFn: async ({ signal }) => (await reviewAccess(general, signal)).status?.allowed === true
  });
  const project = useQuery({
    queryKey: ['rules', namespace],
    enabled: enabled && !!namespace && (!cluster || wide.isError || wide.data === false),
    staleTime: 60_000,
    queryFn: async ({ signal }) => (await api('/apis/authorization.k8s.io/v1/selfsubjectrulesreviews', 'POST', {
      apiVersion: 'authorization.k8s.io/v1', kind: 'SelfSubjectRulesReview', spec: { namespace }
    }, {}, signal)).status
  });
  const matched = project.data?.resourceRules?.some((rule: unknown) => matches(rule, { ...access, name }));
  const fallback = useQuery({
    queryKey: ['workload-named-access', access],
    enabled: enabled && !!namespace && wide.data !== true && !matched && (project.isError || project.data?.incomplete === true),
    staleTime: 60_000,
    queryFn: async ({ signal }) => (await reviewAccess(access, signal)).status?.allowed === true
  });
  return enabled && (wide.data === true && !wide.isError || !!matched && !project.isError || fallback.data === true && !fallback.isError);
}

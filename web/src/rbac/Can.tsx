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

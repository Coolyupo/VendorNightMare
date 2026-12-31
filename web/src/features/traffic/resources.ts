import type { Resource } from '../../api/discovery';
import type { PodObject, WorkloadObject } from '../workloads/data';

function trafficResource(group: string, name: string, kind: string, version = 'v1'): Resource {
  return {
    group,
    version,
    name,
    kind,
    namespaced: true,
    verbs: ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete'],
  };
}

export const ingresses = trafficResource('networking.k8s.io', 'ingresses', 'Ingress');
export const services = trafficResource('', 'services', 'Service');
export const endpointSlices = trafficResource('discovery.k8s.io', 'endpointslices', 'EndpointSlice');
export const networkPolicies = trafficResource('networking.k8s.io', 'networkpolicies', 'NetworkPolicy');

export interface LabelSelectorRequirement {
  key: string;
  operator: string;
  values?: string[];
}

export interface LabelSelector {
  matchLabels?: Record<string, string>;
  matchExpressions?: LabelSelectorRequirement[];
}

export interface IngressServiceBackend {
  name: string;
  port?: {
    name?: string;
    number?: number;
  };
}

export interface IngressBackend {
  service?: IngressServiceBackend;
  resource?: {
    apiGroup?: string;
    kind?: string;
    name?: string;
  };
}

export interface IngressPath {
  path?: string;
  pathType?: string;
  backend?: IngressBackend;
}

export interface IngressRule {
  host?: string;
  http?: {
    paths?: IngressPath[];
  };
}

export interface IngressObject extends WorkloadObject {
  spec?: {
    ingressClassName?: string;
    defaultBackend?: IngressBackend;
    rules?: IngressRule[];
    tls?: Array<{ hosts?: string[]; secretName?: string }>;
  };
  status?: {
    loadBalancer?: {
      ingress?: Array<{ ip?: string; hostname?: string }>;
    };
  };
}

export interface ServicePort {
  name?: string;
  protocol?: string;
  port: number;
  targetPort?: number | string;
  nodePort?: number;
}

export interface ServiceObject extends WorkloadObject {
  spec?: {
    type?: string;
    clusterIP?: string;
    externalName?: string;
    selector?: Record<string, string>;
    ports?: ServicePort[];
  };
}

export interface EndpointEntry {
  addresses?: string[];
  conditions?: {
    ready?: boolean;
    serving?: boolean;
    terminating?: boolean;
  };
  targetRef?: {
    kind?: string;
    name?: string;
    namespace?: string;
    uid?: string;
  };
  nodeName?: string;
}

export interface EndpointPort {
  name?: string;
  protocol?: string;
  port?: number;
}

export interface EndpointSliceObject extends WorkloadObject {
  addressType?: string;
  endpoints?: EndpointEntry[];
  ports?: EndpointPort[];
}

export interface NetworkPolicyPort {
  protocol?: string;
  port?: number | string;
  endPort?: number;
}

export interface NetworkPolicyPeer {
  podSelector?: LabelSelector;
  namespaceSelector?: LabelSelector;
  ipBlock?: { cidr: string; except?: string[] };
}

export interface NetworkPolicyRule {
  ports?: NetworkPolicyPort[];
  /** Ingress rules use `from`, egress rules use `to`. */
  from?: NetworkPolicyPeer[];
  to?: NetworkPolicyPeer[];
}

export type NamespaceObject = WorkloadObject;

export interface NetworkPolicyObject extends WorkloadObject {
  spec?: {
    podSelector?: LabelSelector;
    policyTypes?: string[];
    ingress?: NetworkPolicyRule[];
    egress?: NetworkPolicyRule[];
  };
}

export interface LoadedResources<T> {
  loaded: boolean;
  items: T[];
  /** Why the read is not usable. Absent when it is loaded or the cause does not matter. */
  reason?: 'loading' | 'denied' | 'failed';
}

export interface TrafficSnapshot {
  ingresses: LoadedResources<IngressObject>;
  services: LoadedResources<ServiceObject>;
  endpointSlices: LoadedResources<EndpointSliceObject>;
  pods: LoadedResources<PodObject>;
  networkPolicies: LoadedResources<NetworkPolicyObject>;
}

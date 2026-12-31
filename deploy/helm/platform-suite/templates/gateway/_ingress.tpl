{{- define "platform-suite.gateway.validateIngress" -}}
{{- $ingress := default (dict) .Values.gateway.ingress -}}
{{- if eq (toString (get $ingress "insecureHttp")) "true" -}}
  {{- if get $ingress "tlsSecretName" -}}
    {{- fail "gateway.ingress.insecureHttp=true cannot be used with gateway.ingress.tlsSecretName. Remove the TLS secret or set insecureHttp=false." -}}
  {{- end -}}
  {{- if get $ingress "tls" -}}
    {{- fail "gateway.ingress.insecureHttp=true cannot be used with gateway.ingress.tls. Remove the TLS entries or set insecureHttp=false." -}}
  {{- end -}}
{{- end -}}
{{- if get $ingress "enabled" -}}
  {{- $host := get $ingress "host" | toString -}}
  {{- if not (trim $host) -}}
    {{- fail "gateway.ingress.host is required when gateway.ingress.enabled=true. Set it to the Console hostname." -}}
  {{- end -}}
  {{- $domain := trimPrefix "*." $host -}}
  {{- $label := "[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?" -}}
  {{- if or (gt (len $host) 253) (not (regexMatch (printf "^%s(\\.%s)*$" $label $label) $domain)) (regexMatch "^[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+$" $domain) -}}
    {{- fail "gateway.ingress.host must be a lowercase DNS hostname (optional leading *.), without a scheme, port, path, or whitespace." -}}
  {{- end -}}
{{- end -}}
{{- end -}}

{{- define "platform-suite.gateway.insecureHttp" -}}
{{- $ingress := default (dict) .Values.gateway.ingress -}}
{{- if and .Values.gateway.enabled (get $ingress "enabled") (eq (toString (get $ingress "insecureHttp")) "true") -}}
true
{{- end -}}
{{- end -}}

{{- define "platform-suite.gateway.origins" -}}
{{- $origins := default (list) .Values.gateway.allowedOrigins -}}
{{- $ingress := default (dict) .Values.gateway.ingress -}}
{{- $host := get $ingress "host" | toString -}}
{{- if and .Values.gateway.enabled (get $ingress "enabled") (not (hasPrefix "*." $host)) -}}
  {{- $scheme := ternary "http" "https" (eq (include "platform-suite.gateway.insecureHttp" .) "true") -}}
  {{- $origins = append $origins (printf "%s://%s" $scheme $host) -}}
{{- end -}}
{{- $origins | uniq | toJson -}}
{{- end -}}

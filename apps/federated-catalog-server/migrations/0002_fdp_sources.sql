-- Registered FAIR Data Points this catalog federates queries to. This is the only durable state
-- federated-catalog-server owns: no dataset data is ever copied in, only source endpoints to query live.
CREATE TABLE fdp_sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    label TEXT NOT NULL,
    base_url TEXT NOT NULL,
    sparql_endpoint_url TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT true,
    last_health_check_at TIMESTAMPTZ,
    last_health_status TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

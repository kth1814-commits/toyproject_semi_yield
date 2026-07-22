import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

type RawWaferRow = Record<string, unknown>;

type WaferRecord = {
  lot_id: string;
  wafer_id: string;
  process_date: string;
  product_type: string | null;
  technology_node: string | null;
  etch_tool: string | null;
  litho_tool: string | null;
  deposition_tool: string | null;
  implant_tool: string | null;
  source_system: string;
};

type ProcessMeasurement = {
  wafer_record_id?: string;
  lot_id: string;
  wafer_id: string;
  measurement_date: string;
  etch_rate: number | null;
  pressure: number | null;
  temperature: number | null;
  exposure_time: number | null;
  focus_offset: number | null;
  dose: number | null;
  deposition_rate: number | null;
  thickness_uniformity: number | null;
  implant_energy: number | null;
  tilt_angle: number | null;
  critical_dimension: number | null;
  oxide_thickness: number | null;
  resistivity: number | null;
  vth: number | null;
  leakage_current: number | null;
  resistance: number | null;
  defect_count: number | null;
  defect_density: number | null;
  yield_value: number | null;
  data_quality_status: "complete" | "partial" | "insufficient";
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const requiredEnv = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
};

const requiredAnyEnv = (names: string[]) => {
  for (const name of names) {
    const value = Deno.env.get(name);
    if (value) return value;
  }
  throw new Error(`Missing required environment variable: ${names.join(" or ")}`);
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const toStringOrNull = (value: unknown): string | null => {
  if (value === undefined || value === null || value === "") return null;
  return String(value);
};

const toNumberOrNull = (value: unknown): number | null => {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const toIntegerOrNull = (value: unknown): number | null => {
  const parsed = toNumberOrNull(value);
  return parsed === null ? null : Math.trunc(parsed);
};

const requireString = (row: RawWaferRow, key: string): string => {
  const value = toStringOrNull(row[key]);
  if (!value) {
    throw new Error(`Missing required field: ${key}`);
  }
  return value;
};

const formatDate = (value: Date) => value.toISOString().slice(0, 10);

const addDays = (date: Date, days: number) => {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
};

const seededNoise = (seed: number, scale = 1) => {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return (x - Math.floor(x) - 0.5) * 2 * scale;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function generateMockRows(count = 1250): RawWaferRow[] {
  const rows: RawWaferRow[] = [];
  const baseDate = new Date("2023-01-01T00:00:00.000Z");
  const productTypes = ["CPU", "GPU", "MEMORY", "ASIC"];
  const nodes = ["7nm", "10nm", "14nm"];

  for (let i = 0; i < count; i += 1) {
    const lotIndex = Math.floor(i / 25) + 1;
    const waferIndex = (i % 25) + 1;
    const date = formatDate(addDays(baseDate, lotIndex - 1));
    const lotDrift = seededNoise(lotIndex, 1);
    const waferNoise = seededNoise(i + 1, 1);
    const defectSpike = waferIndex % 17 === 0 || lotIndex % 13 === 0 ? 0.22 : 0;
    const criticalDimension = 21.2 + lotDrift * 0.7 + waferNoise * 1.1;
    const vth = 0.6 + seededNoise(i + 11, 0.055) + lotDrift * 0.012;
    const defectDensity = clamp(0.62 + seededNoise(i + 21, 0.19) + defectSpike, 0.05, 1.35);
    const resistance = 98 + seededNoise(i + 31, 8) + lotDrift * 3;
    const leakageCurrent = clamp(0.00022 + seededNoise(i + 41, 0.00013), 0.00004, 0.00062);
    const cdPenalty = Math.abs(criticalDimension - 21.2) * 0.07;
    const vthPenalty = Math.abs(vth - 0.6) * 1.3;
    const defectPenalty = Math.max(0, defectDensity - 0.75) * 0.42;
    const leakagePenalty = Math.max(0, leakageCurrent - 0.00028) * 240;
    const yieldValue = clamp(0.94 - cdPenalty - vthPenalty - defectPenalty - leakagePenalty + seededNoise(i + 51, 0.025), 0.15, 0.98);

    rows.push({
      lot_id: `LOT_${String(lotIndex).padStart(4, "0")}`,
      wafer_id: `W${String(waferIndex).padStart(3, "0")}`,
      product_type: productTypes[lotIndex % productTypes.length],
      technology_node: nodes[lotIndex % nodes.length],
      process_date: date,
      etch_tool: `ETCH_${String((lotIndex % 4) + 1).padStart(2, "0")}`,
      litho_tool: `LITHO_${String((lotIndex % 3) + 1).padStart(2, "0")}`,
      deposition_tool: `DEP_${String((lotIndex % 4) + 1).padStart(2, "0")}`,
      implant_tool: `IMP_${String((lotIndex % 3) + 1).padStart(2, "0")}`,
      etch_rate: 3.45 + seededNoise(i + 61, 0.22),
      pressure: 150 + seededNoise(i + 71, 7),
      temperature: 67 + seededNoise(i + 81, 3),
      exposure_time: 1.55 + seededNoise(i + 91, 0.13),
      focus_offset: 0.02 + seededNoise(i + 101, 0.014),
      dose: 1_000_000_000_000_000 + seededNoise(i + 111, 35_000_000_000_000),
      deposition_rate: 2.0 + seededNoise(i + 121, 0.18),
      thickness_uniformity: 1.55 + seededNoise(i + 131, 0.35),
      implant_energy: 50 + seededNoise(i + 141, 4),
      tilt_angle: 7 + seededNoise(i + 151, 0.7),
      critical_dimension: criticalDimension,
      oxide_thickness: 55 + seededNoise(i + 161, 2.4),
      resistivity: 2.35 + seededNoise(i + 171, 0.55),
      defect_count: Math.max(0, Math.round(520 + defectDensity * 160 + seededNoise(i + 181, 45))),
      defect_density: defectDensity,
      vth,
      leakage_current: leakageCurrent,
      resistance,
      yield: yieldValue,
    });
  }

  return rows;
}

function parseCsv(csvText: string): RawWaferRow[] {
  const lines = csvText.trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];

  const headers = splitCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const values = splitCsvLine(line);
    return headers.reduce<RawWaferRow>((row, header, index) => {
      row[header] = values[index] ?? "";
      return row;
    }, {});
  });
}

function splitCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    const next = line[i + 1];

    if (char === '"' && next === '"') {
      current += '"';
      i += 1;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === "," && !inQuotes) {
      values.push(current);
      current = "";
    } else {
      current += char;
    }
  }

  values.push(current);
  return values;
}

function normalizeRow(row: RawWaferRow, sourceSystem: string): { wafer: WaferRecord; measurement: ProcessMeasurement } {
  const lotId = requireString(row, "lot_id");
  const waferId = requireString(row, "wafer_id");
  const processDate = requireString(row, "process_date");

  const keyMetrics = [
    "critical_dimension",
    "vth",
    "defect_density",
    "resistance",
    "yield",
  ];
  const missingKeyMetrics = keyMetrics.filter((key) => toNumberOrNull(row[key]) === null);
  const dataQualityStatus =
    missingKeyMetrics.length === 0 ? "complete" : missingKeyMetrics.length <= 2 ? "partial" : "insufficient";

  const wafer: WaferRecord = {
    lot_id: lotId,
    wafer_id: waferId,
    process_date: processDate,
    product_type: toStringOrNull(row.product_type),
    technology_node: toStringOrNull(row.technology_node),
    etch_tool: toStringOrNull(row.etch_tool),
    litho_tool: toStringOrNull(row.litho_tool),
    deposition_tool: toStringOrNull(row.deposition_tool),
    implant_tool: toStringOrNull(row.implant_tool),
    source_system: sourceSystem,
  };

  const measurement: ProcessMeasurement = {
    lot_id: lotId,
    wafer_id: waferId,
    measurement_date: processDate,
    etch_rate: toNumberOrNull(row.etch_rate),
    pressure: toNumberOrNull(row.pressure),
    temperature: toNumberOrNull(row.temperature),
    exposure_time: toNumberOrNull(row.exposure_time),
    focus_offset: toNumberOrNull(row.focus_offset),
    dose: toNumberOrNull(row.dose),
    deposition_rate: toNumberOrNull(row.deposition_rate),
    thickness_uniformity: toNumberOrNull(row.thickness_uniformity),
    implant_energy: toNumberOrNull(row.implant_energy),
    tilt_angle: toNumberOrNull(row.tilt_angle),
    critical_dimension: toNumberOrNull(row.critical_dimension),
    oxide_thickness: toNumberOrNull(row.oxide_thickness),
    resistivity: toNumberOrNull(row.resistivity),
    vth: toNumberOrNull(row.vth),
    leakage_current: toNumberOrNull(row.leakage_current),
    resistance: toNumberOrNull(row.resistance),
    defect_count: toIntegerOrNull(row.defect_count),
    defect_density: toNumberOrNull(row.defect_density),
    yield_value: toNumberOrNull(row.yield),
    data_quality_status: dataQualityStatus,
  };

  return { wafer, measurement };
}

async function loadInputRows(request: Request): Promise<{ rows: RawWaferRow[]; sourceSystem: string }> {
  const useMockData = (Deno.env.get("USE_MOCK_DATA") ?? "true").toLowerCase() === "true";
  const apiUrl = Deno.env.get("WAFER_DATA_API_URL");
  const apiKey = Deno.env.get("WAFER_DATA_API_KEY");

  if (!useMockData && apiUrl && apiKey) {
    const response = await fetch(apiUrl, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(`External wafer API failed: ${response.status} ${await response.text()}`);
    }

    const payload = await response.json();
    const rows = Array.isArray(payload) ? payload : payload.rows;
    if (!Array.isArray(rows)) {
      throw new Error("External wafer API response must be an array or { rows: [...] }");
    }

    return { rows, sourceSystem: "external_api" };
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const payload = await request.json().catch(() => null);
    const rows = Array.isArray(payload) ? payload : payload?.rows;
    if (Array.isArray(rows) && rows.length > 0) {
      return { rows, sourceSystem: "request_json" };
    }
  }

  if (contentType.includes("text/csv")) {
    const text = await request.text();
    const rows = parseCsv(text);
    if (rows.length > 0) {
      return { rows, sourceSystem: "request_csv" };
    }
  }

  const mockCount = Number(Deno.env.get("MOCK_WAFER_COUNT") ?? "1250");
  return { rows: generateMockRows(Number.isFinite(mockCount) ? mockCount : 1250), sourceSystem: "mock" };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = requiredAnyEnv(["SUPABASE_URL", "PROJECT_SUPABASE_URL"]);
    const serviceRoleKey = requiredAnyEnv(["SUPABASE_SERVICE_ROLE_KEY", "PROJECT_SUPABASE_SERVICE_ROLE_KEY"]);
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    const { rows, sourceSystem } = await loadInputRows(request);
    const normalized = rows.map((row) => normalizeRow(row, sourceSystem));
    const wafers = normalized.map((entry) => entry.wafer);

    const { data: upsertedWafers, error: waferError } = await supabase
      .from("wafers")
      .upsert(wafers, { onConflict: "lot_id,wafer_id,process_date" })
      .select("id,lot_id,wafer_id,process_date");

    if (waferError) throw waferError;

    const waferIdByKey = new Map<string, string>();
    for (const wafer of upsertedWafers ?? []) {
      waferIdByKey.set(`${wafer.lot_id}|${wafer.wafer_id}|${wafer.process_date}`, wafer.id);
    }

    const measurements = normalized.map((entry) => {
      const key = `${entry.measurement.lot_id}|${entry.measurement.wafer_id}|${entry.measurement.measurement_date}`;
      return {
        ...entry.measurement,
        wafer_record_id: waferIdByKey.get(key),
      };
    });

    const { data: upsertedMeasurements, error: measurementError } = await supabase
      .from("process_measurements")
      .upsert(measurements, { onConflict: "lot_id,wafer_id,measurement_date" })
      .select("id,data_quality_status");

    if (measurementError) throw measurementError;

    const qualityCounts = (upsertedMeasurements ?? []).reduce<Record<string, number>>((acc, row) => {
      acc[row.data_quality_status] = (acc[row.data_quality_status] ?? 0) + 1;
      return acc;
    }, {});

    return jsonResponse({
      sourceSystem,
      receivedRows: rows.length,
      upsertedWafers: upsertedWafers?.length ?? 0,
      upsertedMeasurements: upsertedMeasurements?.length ?? 0,
      dataQuality: qualityCounts,
    });
  } catch (error) {
    console.error(error);
    return jsonResponse(
      {
        error: error instanceof Error ? error.message : "Unknown fetch-wafer-data error",
      },
      500,
    );
  }
});

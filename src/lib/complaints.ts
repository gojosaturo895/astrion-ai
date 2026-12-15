import { createClient } from "@supabase/supabase-js";

export type ComplaintRecord = {
  id: string;
  userId: string | null;
  userEmail: string;
  category: string;
  subject: string;
  message: string;
  createdAt: string;
  emailSent: boolean;
  emailProvider: string | null;
  status: "new" | "resolved";
};

const COMPLAINTS_BUCKET = "astrion-complaints";
let bucketEnsured = false;

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function ensureComplaintsBucket() {
  const admin = getAdminClient();
  if (!admin) return null;
  if (!bucketEnsured) {
    await admin.storage
      .createBucket(COMPLAINTS_BUCKET, {
        public: false,
        fileSizeLimit: 1024 * 1024,
      })
      .catch(() => null);
    bucketEnsured = true;
  }
  return admin;
}

export async function saveComplaintRecord(record: ComplaintRecord): Promise<boolean> {
  const admin = await ensureComplaintsBucket();
  if (!admin) return false;

  const ts = Date.now();
  const path = `records/${ts}-${record.id}.json`;
  const payload = Buffer.from(JSON.stringify(record, null, 2), "utf8");

  const { error } = await admin.storage
    .from(COMPLAINTS_BUCKET)
    .upload(path, payload, {
      contentType: "application/json",
      upsert: false,
    });

  if (error) {
    console.error("Failed to save complaint record:", error.message);
    return false;
  }
  return true;
}

export async function listComplaintRecords(limit = 60): Promise<ComplaintRecord[]> {
  const admin = await ensureComplaintsBucket();
  if (!admin) return [];

  const { data: files, error } = await admin.storage
    .from(COMPLAINTS_BUCKET)
    .list("records", {
      limit,
      sortBy: { column: "name", order: "desc" },
    });

  if (error || !files || files.length === 0) {
    return [];
  }

  const jsonFiles = files.filter((f) => f.name.endsWith(".json"));
  const results = await Promise.all(
    jsonFiles.map(async (file) => {
      try {
        const { data, error: dlErr } = await admin.storage
          .from(COMPLAINTS_BUCKET)
          .download(`records/${file.name}`);
        if (dlErr || !data) return null;
        const text = await data.text();
        return JSON.parse(text) as ComplaintRecord;
      } catch {
        return null;
      }
    })
  );

  return results
    .filter((item): item is ComplaintRecord => item !== null)
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
}

export async function updateComplaintRecordStatus(
  complaintId: string,
  status: "new" | "resolved"
): Promise<boolean> {
  const admin = await ensureComplaintsBucket();
  if (!admin) return false;

  const { data: files, error } = await admin.storage
    .from(COMPLAINTS_BUCKET)
    .list("records", {
      limit: 500,
      sortBy: { column: "name", order: "desc" },
    });
  if (error || !files) return false;

  const match = files.find((f) => f.name.endsWith(`-${complaintId}.json`));
  if (!match) return false;

  const fullPath = `records/${match.name}`;
  const { data: dlData, error: dlErr } = await admin.storage
    .from(COMPLAINTS_BUCKET)
    .download(fullPath);
  if (dlErr || !dlData) return false;

  const parsed = JSON.parse(await dlData.text()) as ComplaintRecord;
  parsed.status = status;

  const { error: upErr } = await admin.storage
    .from(COMPLAINTS_BUCKET)
    .upload(fullPath, Buffer.from(JSON.stringify(parsed, null, 2), "utf8"), {
      contentType: "application/json",
      upsert: true,
    });

  return !upErr;
}

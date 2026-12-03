"use server";

import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { job, product, productVariant, company } from "@/lib/db/schema";
import { getViewer } from "@/lib/viewer-server";
import { can } from "@/lib/entitlements";
import type { CatalogProduct } from "@/lib/sample-catalog";
import { deliveryTag, isDeliveryMode, type DeliveryMode } from "@/lib/product-delivery";
import { publicShowroomVisibility } from "@/lib/services/product-visibility";

/**
 * Jobs are a professional-only surface. These exports live in a `"use server"`
 * module, so a page redirect alone is not enough: the functions themselves are
 * callable as server actions. Reject callers who haven't completed the
 * professional profile before touching job data.
 */
async function requireJobBoard(): Promise<void> {
  const viewer = await getViewer();
  if (!can(viewer, "jobBoard")) throw new Error("Forbidden — a professional profile is required");
}

export type JobCard = { id: string; title: string; company: string; location: string; desc: string; tags: string[]; salary: string; time: string; ownerUserId: string; recruiterName: string; applyMethod: "nomarc" | "url" | "email"; applyTarget: string | null };
export type AvailabilityKey = "in_stock" | "made_to_order" | "rentable";
export type ProductCard = {
  id: string; name: string; supplier: string; location: string; avail: string; tags: string[]; img: string;
  /** The selling COMPANY's Nomarc verification (company.verified) — never a
   *  product-level check. Only meaningful alongside `vendorCompanyId`: without a
   *  company record there is no verification to report. */
  verified: boolean;
  price: number;
  /** Only set when the supplier actually recorded an availability. Absent means
   *  unknown — the storefront's "In stock now" rail must not claim it. */
  availabilityKey?: AvailabilityKey;
  /** Human-readable lead time for made-to-order listings, e.g. "14 Days". */
  leadTime?: string;
  /** The exhibitor-chosen taxonomy category (product.category) — the hub matches
   *  its category rails on this before falling back to tag text. */
  category?: string;
  /** For cart attribution (multi-vendor checkout split) — the exhibitor's company id + unit of sale. */
  vendorCompanyId?: string; unit?: string;
  /** The selling company's uploaded logo (company.avatarUrl), shown on supplier cards. */
  vendorLogo?: string;
  /** True when the product has at least one variant — quick-view is bypassed for
   *  these (variant selection needs the full PDP). Undefined = unknown. */
  hasVariants?: boolean;
  /** Product blurb — the hub search matches on it alongside name/category/tags. */
  description?: string;
  /** ISO timestamp — powers the "Recently added" storefront rail. */
  createdAt?: string;
  /** Omitted for legacy products until the exhibitor sets delivery coverage. */
  deliveryLabel?: string;
};

type DeliveryInfo = { mode: DeliveryMode | null; states: string[] };

async function getDeliveryInfo(ids: string[]): Promise<Map<string, DeliveryInfo>> {
  if (!ids.length) return new Map();
  try {
    const rows = await db.select({
      id: product.id, mode: product.deliveryMode, states: product.deliveryStates,
    }).from(product).where(inArray(product.id, ids));
    return new Map(rows.map((row) => [row.id, {
      mode: isDeliveryMode(row.mode) ? row.mode : null,
      states: row.states ?? [],
    }]));
  } catch {
    // Migration 0066 is additive; keep public product browsing available until applied.
    return new Map();
  }
}

const naira = (n: number) => `₦${(n / 1000).toLocaleString()}k`;
function ago(d: Date | string) {
  const t = typeof d === "string" ? new Date(d) : d;
  const days = Math.floor((Date.now() - t.getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "1d ago";
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}
const AVAIL: Record<string, string> = { in_stock: "In Stock", made_to_order: "Made to Order", rentable: "Available for Rent" };
/** Rows carrying no availability (legacy/imported listings — the exhibitor form
 *  always writes one) stay unknown rather than defaulting to "in stock": a
 *  buyer reading "Ready to ship" off a blank column is being told something the
 *  supplier never said. */
const AVAIL_KEY = (a: string | null): AvailabilityKey | undefined =>
  a === "in_stock" || a === "made_to_order" || a === "rentable" ? a : undefined;
const UNKNOWN_AVAIL = "Availability on request";

function toJobCard(j: typeof job.$inferSelect): JobCard {
  return {
    id: j.id,
    title: j.title,
    company: j.company ?? "",
    location: j.location ?? "",
    desc: j.description ?? "",
    tags: [j.employmentType, j.experienceLevel, j.workModel].filter(Boolean) as string[],
    salary: j.salaryMin != null && j.salaryMax != null ? `${naira(j.salaryMin)} – ${naira(j.salaryMax)} /m` : "",
    time: ago(j.createdAt),
    ownerUserId: j.ownerUserId,
    recruiterName: j.recruiterName ?? "",
    // Legacy rows may have NULL/unknown values here — treat them as the
    // original Nomarc application flow.
    applyMethod: j.applyMethod === "url" || j.applyMethod === "email" ? j.applyMethod : "nomarc",
    applyTarget: j.applyTarget ?? null,
  };
}

/** Open, published jobs for the browse list (newest first). */
export async function getJobsForBrowse(): Promise<JobCard[]> {
  await requireJobBoard();
  return getPublicJobsForBrowse();
}

/**
 * Ungated version of the browse list for the PUBLIC job pages (shared links).
 * Job listings are public; only the professional-only surfaces (browse inside
 * the dashboard, apply) require the job-board capability. Keeping the read
 * ungated lets a shared `/jobs/[id]` render for a logged-out visitor.
 */
export async function getPublicJobsForBrowse(): Promise<JobCard[]> {
  const rows = await db.select().from(job).where(and(eq(job.status, "open"), eq(job.draft, false))).orderBy(desc(job.createdAt));
  return rows.map(toJobCard);
}

/** A single job (for the apply page header). */
/** `job.id` is a uuid column, and comparing it to a malformed literal makes
 *  CockroachDB raise "invalid input syntax for type uuid" rather than returning
 *  no rows. That threw straight out of the /dashboard/jobs/apply server component
 *  and crashed the page, when the right answer is "no such job". */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getJobById(id: string): Promise<JobCard | null> {
  await requireJobBoard();
  if (!UUID_RE.test(id.trim())) return null;
  const rows = await db.select().from(job).where(eq(job.id, id)).limit(1);
  const j = rows[0];
  return j ? toJobCard(j) : null;
}

/**
 * Ungated single-job read for the PUBLIC job page. Unlike `getJobById` (used by
 * the professional dashboard, which may open a closed/draft job the viewer
 * owns), this only resolves jobs that are actually published and open, so a
 * shared link to a closed job 404s instead of leaking an unpublished listing.
 */
export async function getPublicJobById(id: string): Promise<JobCard | null> {
  if (!UUID_RE.test(id.trim())) return null;
  const rows = await db
    .select()
    .from(job)
    .where(and(eq(job.id, id), eq(job.status, "open"), eq(job.draft, false)))
    .limit(1);
  const j = rows[0];
  return j ? toJobCard(j) : null;
}

/**
 * Published products joined with their company (supplier + location).
 *
 * `publicShowroomVisibility()` keeps a lapsed trial's catalogue out of the Hub,
 * category rails and the hub's client-side search. Owner-facing reads in
 * products.ts deliberately do not use this filter.
 */
export async function getProductsForBrowse(): Promise<ProductCard[]> {
  // Select explicit columns rather than `SELECT *` so the public hub keeps
  // working even on databases where the `lead_time_value`/`lead_time_unit`
  // columns (migration 0064) have not yet been applied. The admin query uses
  // raw SQL with explicit columns and survives this; the public Drizzle
  // query did not.
  const rows = await db
    .select({
      id: product.id, name: product.name, category: product.category,
      retailMin: product.retailMin, stock: product.stock, status: product.status,
      createdAt: product.createdAt, coverUrl: product.coverUrl, description: product.description,
      tags: product.tags, unit: product.unit, availability: product.availability,
      companyId: product.companyId,
      coName: company.name, coLoc: company.headquarters, coVerified: company.verified, coLogo: company.avatarUrl,
    })
    .from(product)
    .innerJoin(company, eq(product.companyId, company.id))
      .where(and(eq(product.draft, false), publicShowroomVisibility()))
      .orderBy(desc(company.verified), desc(product.createdAt));

  const deliveryById = await getDeliveryInfo(rows.map((row) => row.id));

  // Which of these products carry variants? One grouped read beats N per-card
  // lookups; resilient (→ empty set) so the browse never breaks on this.
  let variantOf = new Set<string>();
  try {
    const vRows = await db
      .select({ productId: productVariant.productId })
      .from(productVariant)
      .groupBy(productVariant.productId);
    variantOf = new Set(vRows.map((v) => v.productId));
  } catch { variantOf = new Set(); }

  return rows.map(({
    id, name, category, retailMin, stock, status, createdAt, coverUrl, description, tags, unit, availability, companyId,
    coName, coLoc, coVerified, coLogo,
  }) => {
    const availabilityKey = AVAIL_KEY(availability);
    const delivery = deliveryById.get(id);
    return {
      id,
      name,
      supplier: coName,
      location: coLoc ?? "",
      avail: availabilityKey ? AVAIL[availabilityKey] : UNKNOWN_AVAIL,
      availabilityKey,
      leadTime: undefined,
      tags: tags ?? [],
      img: coverUrl ?? "",
      verified: coVerified ?? false,
      price: retailMin ?? 0,
      category: category ?? undefined,
      vendorCompanyId: companyId,
      unit: unit ?? "unit",
      vendorLogo: coLogo ?? undefined,
      hasVariants: variantOf.has(id),
      description: description ?? "",
      createdAt: new Date(createdAt).toISOString(),
      deliveryLabel: deliveryTag(delivery?.mode, delivery?.states),
    };
  });
}

/** Public single product (for the Exhibition Hub PDP) → the presentational
 *  CatalogProduct shape the ProductView renders. Published products only. */
export async function getBrowseProductById(productId: string): Promise<CatalogProduct | null> {
  const rows = await db
    .select({
      id: product.id, name: product.name, sku: product.sku, status: product.status,
      category: product.category, type: product.type, vendorName: product.vendorName,
      tags: product.tags, retailMin: product.retailMin, retailMax: product.retailMax,
      wholesaleMin: product.wholesaleMin, wholesaleMax: product.wholesaleMax,
      costPerItem: product.costPerItem, stock: product.stock, unit: product.unit,
      coverUrl: product.coverUrl, gallery: product.gallery, description: product.description,
      specs: product.specs, availability: product.availability, companyId: product.companyId,
      coName: company.name, coOwnerUserId: company.ownerUserId, coVerified: company.verified,
      createdAt: product.createdAt, updatedAt: product.updatedAt,
    })
    .from(product)
    .innerJoin(company, eq(product.companyId, company.id))
    .where(and(eq(product.id, productId), eq(product.draft, false), publicShowroomVisibility()))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const delivery = (await getDeliveryInfo([row.id])).get(row.id);
  const {
    id, name, sku, status, category, type, vendorName, tags, retailMin, retailMax,
    wholesaleMin, wholesaleMax, costPerItem, stock, unit, coverUrl, gallery, description,
    specs, availability, companyId, coName, coOwnerUserId, coVerified,
    createdAt, updatedAt,
  } = row;
  const vs = await db.select().from(productVariant).where(eq(productVariant.productId, id)).orderBy(asc(productVariant.sortOrder));
  const images = [coverUrl, ...(gallery ?? [])].filter(Boolean) as string[];
  const stockValue = stock ?? 0;
  const stockLevel: "high" | "low" | "out" = stockValue <= 0 ? "out" : stockValue < 10 ? "low" : "high";
  return {
    id,
    name,
    sku: sku ?? "",
    status: (status as "active" | "draft" | "archived") ?? "active",
    category: category ?? "",
    type: type ?? "",
    vendor: vendorName || coName || "",
    tags: tags ?? [],
    retailMin: retailMin ?? 0,
    retailMax: retailMax ?? undefined,
    wholesaleMin: wholesaleMin ?? 0,
    wholesaleMax: wholesaleMax ?? undefined,
    costPerItem: costPerItem ?? 0,
    stock: stockValue,
    stockLevel,
    unit: unit ?? "unit",
    images,
    description: description ?? "",
    availability: AVAIL_KEY(availability),
    deliveryMode: delivery?.mode ?? null,
    deliveryStates: delivery?.states ?? [],
    verified: coVerified ?? false,
    vendorUserId: coOwnerUserId ?? undefined,
    vendorCompanyId: companyId,
    specs: specs ?? [],
    variants: vs.map((v) => ({ id: v.id, name: v.name, spec: v.spec ?? undefined, price: v.price ?? 0, stock: v.stock ?? 0, sku: v.sku ?? "", status: v.active ?? true })),
    totalSales: 0,
    ordersCount: 0,
    createdAt: new Date(createdAt).toISOString(),
    updatedAt: new Date(updatedAt).toISOString(),
  };
}

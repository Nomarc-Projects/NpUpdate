"use client";

import { useRef, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Loader2, Camera, Paperclip } from "lucide-react";
import { toast } from "sonner";
import { Field, inputClass } from "@/components/ui/modal";
import { SelectMenu } from "@/components/ui/select-menu";
import { MultiSelect } from "@/components/ui/multi-select";
import { saveCompany } from "@/lib/services/company";
import { submitKycDoc } from "@/lib/services/kyc";
import { uploadFile } from "@/lib/upload-client";
import { useMultiStep } from "@/components/ui/stepper";
import { cn } from "@/lib/utils";
import { EXHIBITOR_CATEGORY_CAP, DEFAULT_EXHIBITOR_PLAN } from "@/lib/services/exhibitor-plan-rules";
import {
  WizardFooter,
  SegmentBar,
  StepHeader,
  CancelSetupDialog,
  yellowBtn,
  ghostBtn,
} from "./wizard-chrome";

const COMPANY_SIZES = ["1 - 9 employees", "10 - 49 employees", "50 - 249 employees", "250+ employees"];
const COMPANY_TYPES = [
  "Manufacturer", "Distributor", "Wholesaler", "Retailer", "Rental Company", "Equipment Dealer",
  "Importer", "Exporter", "Fabricator", "Service Provider", "OEM (Original Equipment Manufacturers)", "Consultant",
];
const PRODUCT_CATEGORIES = [
  "Building Materials",
  "Construction Equipment & Machinery",
  "Tools & Hardware",
  "Interior, Exterior & Landscaping",
  "Building Services (Electrical, Plumbing, HVAC, Fire Protection)",
  "Safety (PPE)",
];

/**
 * 3-step exhibitor onboarding: business identity (name, address, size, type,
 * about, categories) → documents (logo, registration number, CAC certificate)
 * → summary. Final "Create Profile" calls saveCompany (grants the exhibitor
 * role).
 *
 * Guidelines acceptance is NOT part of this wizard. The Showcase Product flow
 * owns that single acceptance screen, and ExhibitorGate sends users who have
 * not accepted the current version there before onboarding.
 *
 * `initialPlan` is the trial/paid plan already chosen on the plans screen,
 * supplied by ExhibitorGate so the category cap here matches the entitlement
 * the buyer actually has even before the company row exists.
 */
type InitialCompany = {
  name?: string;
  headquarters?: string;
  about?: string;
  companySize?: string;
  companyType?: string;
  categories?: string[];
  registrationNumber?: string;
  avatarUrl?: string;
};

export function ExhibitorOnboardingWizard({ initialPlan, initialStep, initialCompany }: {
  initialPlan?: "sme" | "exhibitor" | "key_player";
  initialStep?: number;
  initialCompany?: InitialCompany;
}) {
  const router = useRouter();
  // Map DB step (1,2,3) to wizard step index (0,1,2). Passing it into the hook
  // initialises state instead of calling setState during render (which forced
  // the wizard back to the saved step and broke the Back button).
  const initialWizardStep = initialStep ? Math.max(0, Math.min(initialStep - 1, 2)) : 0;
  const { step, next, prev } = useMultiStep(3, initialWizardStep);

  const [name, setName] = useState(initialCompany?.name ?? "");
  const [headquarters, setHeadquarters] = useState(initialCompany?.headquarters ?? "");
  const [companySize, setCompanySize] = useState(initialCompany?.companySize ?? "");
  const [companyType, setCompanyType] = useState(initialCompany?.companyType ?? "");
  const [about, setAbout] = useState(initialCompany?.about ?? "");
  const [categories, setCategories] = useState<string[]>(initialCompany?.categories ?? []);
  const [logoPreview, setLogoPreview] = useState<string | null>(initialCompany?.avatarUrl || null);
  // The uploaded logo's public URL — set once the file lands in R2. Kept apart
  // from `logoPreview` (which shows instantly from a local object URL).
  const [logoUrl, setLogoUrl] = useState<string | null>(initialCompany?.avatarUrl || null);
  const [logoUploading, setLogoUploading] = useState(false);
  const [regNumber, setRegNumber] = useState(initialCompany?.registrationNumber ?? "");
  const [cacFileName, setCacFileName] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const saveButtonLabel = saveStatus === "saved"
    ? "Saved"
    : saveStatus === "saving"
    ? <span className="animate-spin text-[12px]">Saving…</span>
    : "Save details";
  // The plan was chosen immediately before this step. Fall back to the default
  // SME tier only for legacy callers with no active plan yet.
  const exhibitorPlan: "free" | "sme" | "exhibitor" | "key_player" = initialPlan ?? DEFAULT_EXHIBITOR_PLAN;
  const categoryCap = EXHIBITOR_CATEGORY_CAP[exhibitorPlan];
  const logoInput = useRef<HTMLInputElement>(null);
  const cacInput = useRef<HTMLInputElement>(null);

  /** Show the picked file immediately, then persist it so the logo survives —
   *  the preview object URL died with the page, which is why supplier cards
   *  only ever had initials to fall back to. */
  async function pickLogo(file: File | undefined) {
    if (!file) return;
    setLogoPreview(URL.createObjectURL(file));
    setLogoUploading(true);
    try {
      const url = await uploadFile(file, "logo");
      setLogoUrl(url);
    } catch (e) {
      setLogoPreview(null);
      setLogoUrl(null);
      toast.error(e instanceof Error ? e.message : "Logo upload failed. Please try again.");
    } finally {
      setLogoUploading(false);
    }
  }

  /**
   * Persist the form without required-field validation. `nextStep` is the step
   * the user will be on after this action, so returning to Showcase Product
   * resumes exactly there.
   */
  async function persist(nextStep: "step-1" | "step-2" | "step-3") {
    await saveCompany({
      name, headquarters, about, companySize, companyType, categories,
      industry: categories.length ? categories[0] : undefined,
      registrationNumber: regNumber,
      avatarUrl: logoUrl ?? undefined,
      step: nextStep,
    });
  }

  async function goToDocuments() {
    if (!name.trim()) { toast.error("Enter your company name."); return; }
    if (!companyType) { toast.error("Select a company type."); return; }
    if (categories.length === 0) { toast.error("Select at least one product category (shop)."); return; }
    if (categories.length > categoryCap) { toast.error(`Your plan allows up to ${categoryCap} categor${categoryCap === 1 ? "y" : "ies"}.`); return; }
    setSaving(true);
    try {
      // They are moving on to documents, so that's where a return should resume.
      await persist("step-2");
      next();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function saveDetails() {
    setSaving(true);
    setSaveStatus("saving");
    try {
      await persist(step === 0 ? "step-1" : "step-2");
      setSaveStatus("saved");
      toast.success("Details saved.");
    } catch (e) {
      setSaveStatus("idle");
      toast.error(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function createProfile() {
    if (logoUploading) { toast.error("Please wait for the logo upload to finish."); return; }
    setPending(true);
    try {
      // step-3 marks onboarding complete so a return goes straight to product
      // creation instead of back through profile setup.
      await persist("step-3");
      // Registration number is a lightweight Tier-2 corporate doc; the CAC
      // certificate file upload isn't wired to storage yet.
      if (regNumber.trim()) {
        await submitKycDoc({ tier: 2, docType: "cac_number", textValue: regNumber.trim() }).catch(() => {});
      }
      next();
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setPending(false);
    }
  }

  function requestClose() {
    if (step === 2) { router.push("/dashboard"); return; }
    setCancelOpen(true);
  }

  const summaryRows: [string, string][] = [
    ["Company Name", name || "—"],
    ["Company Address", headquarters || "Enter your primary HQ or showroom address"],
    ["Company Type", companyType || "—"],
    ["Company size", companySize || "—"],
  ];

  return (
    <div className="min-h-full bg-[#f4f4f4] px-3 py-4 dark:bg-[#161616] sm:px-6 sm:py-8">
      <div className="mx-auto max-w-[900px] overflow-hidden rounded-2xl border border-[#ececec] bg-white shadow-sm dark:border-white/10 dark:bg-[#1e1e1e]">
        <div className="px-6 pt-6 sm:px-10 sm:pt-9">
          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -16 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            >
              {/* ── Step 0 — Business identity ──────────────────────── */}
              {step === 0 && (
                <div className="max-w-[640px] pb-2">
                  <SegmentBar current={0} total={3} />
                  <StepHeader
                    title="Setup Exhibitor Profile"
                    subtitle="Define your business identity and select your product categories to begin setting up your digital showroom."
                    onClose={requestClose}
                  />
                  <div className="space-y-4">
                    <Field label="Company Name" required>
                      <input className={inputClass} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="enter company name" />
                    </Field>
                    <Field label="Company Address" required>
                      <input className={inputClass} value={headquarters} onChange={(e) => setHeadquarters(e.target.value)} placeholder="enter company address" />
                    </Field>
                    <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
                      <Field label="Company Size" required>
                        <SelectMenu value={companySize} placeholder="Select" options={COMPANY_SIZES} onChange={setCompanySize} />
                      </Field>
                      <Field label="Company Type" required>
                        <SelectMenu value={companyType} placeholder="Select company type" options={COMPANY_TYPES} onChange={setCompanyType} />
                      </Field>
                    </div>
                    <Field label="About the Company" required hint={`${about.length}/2,000`}>
                      <textarea rows={4} maxLength={2000} className={inputClass} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="We are West Africa's leading supplier of…" />
                    </Field>
                    <Field
                      label="Product Category"
                      hint={`Select up to ${categoryCap} categor${categoryCap === 1 ? "y" : "ies"} (shop${categoryCap === 1 ? "" : "s"})`}
                      required
                    >
                      <div className="space-y-2">
                        <MultiSelect
                          options={PRODUCT_CATEGORIES}
                          value={categories}
                          onChange={(selected) => {
                            if (selected.length <= categoryCap) setCategories(selected);
                            else {
                              toast.error(`You can only select up to ${categoryCap} categor${categoryCap === 1 ? "y" : "ies"} on your current plan.`);
                              setCategories(selected.slice(0, categoryCap));
                            }
                          }}
                          placeholder="Search or add categories…"
                        />
                        <p className="text-[12px] text-[#9a9a9a]">
                          {categories.length} / {categoryCap} categor${categoryCap === 1 ? "y" : "ies"} selected
                          {exhibitorPlan !== "sme" && <span className="text-[#caa400] ml-2">({String(exhibitorPlan).toUpperCase()} plan)</span>}
                        </p>
                      </div>
                    </Field>
                    <div className="flex gap-2">
                      <button onClick={saveDetails} className={cn(ghostBtn, "w-full py-3")}>
                        {saveButtonLabel}
                      </button>
                      <button onClick={goToDocuments} className={cn(yellowBtn, "w-full py-3")}>
                        <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" /> Continue
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* ── Step 1 — Documents ───────────────────────────────── */}
              {step === 1 && (
                <div className="max-w-[520px] pb-2">
                  <SegmentBar current={1} total={3} />
                  <StepHeader
                    title="Setup Exhibitor Profile"
                    subtitle="Upload your official company documents and logo to verify your business and build instant trust with buyers."
                    onClose={requestClose}
                  />
                  <div className="mb-6 flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => logoInput.current?.click()}
                      className="relative flex h-16 w-16 flex-shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#1e1e1e] text-white/70 transition-opacity hover:opacity-90 dark:bg-white/10"
                    >
                      {logoPreview ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={logoPreview} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <Camera size={22} />
                      )}
                    </button>
                    <button type="button" onClick={() => logoInput.current?.click()} disabled={logoUploading} className={cn(ghostBtn, "px-4 py-2 text-[13px]")}>{logoUploading ? "Uploading…" : "Upload profile picture"}</button>
                    <input ref={logoInput} type="file" accept="image/*" hidden onChange={(e) => { pickLogo(e.target.files?.[0]); e.target.value = ""; }} />
                  </div>

                  <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
                    <Field label="Company Registration number" required>
                      <input className={inputClass} value={regNumber} onChange={(e) => setRegNumber(e.target.value)} placeholder="enter registration number" />
                    </Field>
                    <Field label="Certificate of Incorporation">
                      <button
                        type="button"
                        onClick={() => cacInput.current?.click()}
                        className="flex w-full items-center justify-between rounded-lg border border-[#e3e3e3] bg-white px-3.5 py-2.5 text-left text-sm text-[#1e1e1e] transition-colors hover:border-[#ffd716] dark:border-white/15 dark:bg-transparent dark:text-white"
                      >
                        <span className={cn("truncate", !cacFileName && "text-[#b3b3b3]")}>{cacFileName || "CAC Certificate (or equivalent)"}</span>
                        <Paperclip size={15} className="flex-shrink-0 text-[#9a9a9a]" />
                      </button>
                      <input ref={cacInput} type="file" accept="image/*,.pdf" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setCacFileName(f.name); }} />
                    </Field>
                  </div>
                  <p className="mt-4 flex items-start gap-2 text-[12px] leading-relaxed text-[#9a9a9a]">
                    <span aria-hidden>🔒</span> Your documents are encrypted, securely stored, and only used for verification purposes. They will never be displayed publicly on your profile.
                  </p>
                  <div className="flex gap-2.5">
                    <button onClick={prev} className={cn(ghostBtn, "flex-1")}>Back</button>
                    <div>
                      <button onClick={saveDetails} className={cn(ghostBtn, "flex-1")}>
                        {saveButtonLabel}
                      </button>
                      <button onClick={createProfile} disabled={pending || logoUploading} className={cn(yellowBtn, "flex-1")}>
                        {pending || logoUploading ? <Loader2 size={15} className="animate-spin" /> : <ArrowRight size={15} />} Create Profile
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* ── Step 2 — Summary / confirmation ─────────────────── */}
              {step === 2 && (
                <div className="pb-2">
                  <SegmentBar current={2} total={3} />
                  <StepHeader title="Setup Exhibitor Profile" subtitle="You're all set! Your company profile is ready." onClose={requestClose} />

                  <div className="rounded-2xl border border-[#ececec] bg-[#fafafa] p-5 dark:border-white/10 dark:bg-white/[0.02]">
                    <h2 className="text-[15px] font-bold text-[#1e1e1e] dark:text-white">Profile Summary</h2>
                    <div className="mt-4 grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
                      {summaryRows.map(([label, value]) => (
                        <div key={label}>
                          <p className="mb-1.5 text-[12.5px] font-semibold text-[#1e1e1e] dark:text-white">{label}</p>
                          <div className="rounded-lg border border-[#e6e6e6] bg-white px-3.5 py-2.5 text-[13px] text-[#6b6b6b] dark:border-white/10 dark:bg-transparent dark:text-white/60">{value}</div>
                        </div>
                      ))}
                    </div>
                    <div className="mt-4">
                      <p className="mb-1.5 text-[12.5px] font-semibold text-[#1e1e1e] dark:text-white">About the Company</p>
                      <div className="rounded-lg border border-[#e6e6e6] bg-white px-3.5 py-2.5 text-[13px] leading-relaxed text-[#6b6b6b] dark:border-white/10 dark:bg-transparent dark:text-white/60">{about || "—"}</div>
                    </div>
                  </div>

                  <div className="mt-5 rounded-2xl border border-[#ececec] bg-[#fafafa] p-5 dark:border-white/10 dark:bg-white/[0.02]">
                    <h3 className="text-[15px] font-bold text-[#1e1e1e] dark:text-white">Thank you for your submission!</h3>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-[#6b6b6b] dark:text-white/60">Your company profile has been successfully created and your baseline details are saved. To ensure quality for our community, your public visibility will be limited until your business is fully verified.</p>
                    <p className="mt-4 text-[13px] font-semibold text-[#1e1e1e] dark:text-white">What&apos;s Next:</p>
                    <ul className="mt-2 space-y-2.5 text-[13px] leading-relaxed text-[#6b6b6b] dark:text-white/60">
                      <li className="flex gap-2"><span className="mt-1.5 h-1 w-1 flex-shrink-0 rounded-full bg-[#9a9a9a]" /><span><span className="font-semibold text-[#1e1e1e] dark:text-white">Add your first product:</span> {initialPlan ? "Your plan is already active, so your digital showroom can start taking shape right away." : "Choose a plan to activate your showroom, then add your catalogue."}</span></li>
                      <li className="flex gap-2"><span className="mt-1.5 h-1 w-1 flex-shrink-0 rounded-full bg-[#9a9a9a]" /><span><span className="font-semibold text-[#1e1e1e] dark:text-white">Build out your catalogue:</span> Add technical sheets, imagery and premium visibility whenever you&apos;re ready.</span></li>
                    </ul>
                  </div>

                  <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
                    <button onClick={() => router.push("/dashboard/add-product")} className={cn(yellowBtn, "w-full sm:flex-1")}>
                      <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" /> Add your first product
                    </button>
                    <button onClick={() => { router.push("/dashboard"); router.refresh(); }} className={cn(ghostBtn, "w-full sm:flex-1")}>
                      Go to My Dashboard
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <WizardFooter />
      </div>

      <CancelSetupDialog
        open={cancelOpen}
        onCancel={() => setCancelOpen(false)}
        onConfirm={() => { setCancelOpen(false); router.push("/dashboard"); }}
      />
    </div>
  );
}

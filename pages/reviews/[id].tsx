import { useMemo, useState } from "react";
import { LoadError } from "../../components/LoadError";
import { useRouter } from "next/router";
import Link from "next/link";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  RefreshCcw, Download, Loader, Pencil, MapPin, ExternalLink, MessageSquare, Tag, AlertTriangle,
} from "lucide-react";
import Layout from "../../components/Layout";
import ReviewTable from "../../components/ReviewTable";
import { Button } from "../../components/ui/button";
import { EditBusinessDialog } from "../../components/EditBusinessDialog";
import { titleCaseName } from "@vrm/lib/tenants/display-name";
import { apiRequest } from "../../lib/queryClient";
import { useToast } from "../../hooks/use-toast";
import { SERVICE_FILTER_UI, servicesFor, type ServiceCategory } from "../../lib/reviewCategories";
import { describeRetag } from "../../components/EditBusinessDialog";

/**
 * A human-readable address out of a Google/Facebook business URL, best-effort. A raw
 * maps URL is noise on a profile header, so pull the place or destination out of it
 * and show that instead, with the URL kept only behind the "Google Maps" link. Falls
 * back to null (caller then hides the address line) rather than showing the raw URL.
 */
function readableAddress(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    const fromParam = url.searchParams.get("daddr") || url.searchParams.get("destination") || url.searchParams.get("q");
    if (fromParam && !/^-?\d+\.\d+,/.test(fromParam)) {
      return clean(fromParam);
    }
    const placeMatch = url.pathname.match(/\/place\/([^/@]+)/);
    if (placeMatch) return clean(placeMatch[1]);
    return null;
  } catch {
    return null;
  }
}
function clean(value: string): string {
  return decodeURIComponent(value.replace(/\+/g, " ")).replace(/\s+/g, " ").trim();
}

interface IBusinessDetails {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  brandColor?: string;
  logoUrl?: string;
}
interface IBusinessUrl {
  _id: string;
  name: string;
  url: string;
  urlHash: string;
  source: "google" | "facebook";
  details?: IBusinessDetails;
  /** Own service categories for reviews; absent means the default list. */
  services?: ServiceCategory[];
}
interface IReviewItem {
  _id?: string;
  reviewId?: string;
  author: string;
  content?: string | null;
  rating?: number | null;
  postedAt?: string;
  source?: "google" | "facebook";
  categories?: string[];
  categorySource?: "rule" | "manual";
  /** Set when a full crawl no longer found this review on the platform. */
  missingSince?: string;
}
interface RetagResult {
  checked: number;
  changed: number;
  manual: number;
  counts: Record<string, number>;
  general: number;
}

/**
 * A single business's profile: its scraped Google/Facebook reviews. Video testimonials
 * live in their own section (/video-reviews) as separate businesses.
 */
export default function BusinessProfile() {
  const router = useRouter();
  const id = typeof router.query.id === "string" ? router.query.id : "";
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  // Which service's reviews the table shows: "all", "general", or a category key.
  const [serviceFilter, setServiceFilter] = useState<string>("all");
  // Show only the reviews the platform no longer shows, so they can be checked and deleted.
  const [onlyMissing, setOnlyMissing] = useState(false);

  const { data, isLoading, error: businessError, refetch: refetchBusinesses } = useQuery<{ businessUrls: IBusinessUrl[] }>({
    queryKey: ["businessUrls"],
    queryFn: () => apiRequest("GET", "/api/business-urls/all"),
  });

  const business = useMemo(
    () => (data?.businessUrls ?? []).find((b) => b._id === id),
    [data, id],
  );

  const { data: reviewsData, isLoading: reviewsLoading, error: reviewsError, refetch: refetchReviews } = useQuery<{ reviews: IReviewItem[] }>({
    queryKey: ["reviews", id],
    queryFn: () =>
      apiRequest(
        "GET",
        `/api/business-urls/by-urlhash/${business!.urlHash}/${business!.source}/reviews`,
      ),
    enabled: Boolean(business?.urlHash),
  });
  const reviews = reviewsData?.reviews ?? [];

  const services = useMemo(() => servicesFor(business ?? null), [business]);

  // Counts per service from what is loaded. General = reviews that name no service.
  const serviceCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    let general = 0;
    for (const r of reviews) {
      const cats = r.categories ?? [];
      if (cats.length === 0) general++;
      for (const c of cats) counts[c] = (counts[c] ?? 0) + 1;
    }
    return { counts, general };
  }, [reviews]);

  const missingCount = useMemo(() => reviews.filter((r) => r.missingSince).length, [reviews]);

  const filteredReviews = useMemo(() => {
    const shown = onlyMissing && missingCount > 0 ? reviews.filter((r) => r.missingSince) : reviews;
    if (serviceFilter === "all") return shown;
    if (serviceFilter === "general") return shown.filter((r) => (r.categories ?? []).length === 0);
    return shown.filter((r) => (r.categories ?? []).includes(serviceFilter));
  }, [reviews, serviceFilter, onlyMissing, missingCount]);

  const retagMutation = useMutation<RetagResult, Error, void>({
    mutationFn: () => apiRequest("POST", `/api/business-urls/${id}/categorize`, {}),
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["reviews", id] });
      toast({ title: "Reviews re-tagged", description: describeRetag(r, services) });
    },
    onError: (e) => toast({ title: "Could not re-tag the reviews", description: e.message, variant: "destructive" }),
  });

  const scrapeMutation = useMutation<{ message: string }, Error, void>({
    mutationFn: () => apiRequest("POST", `/api/business-urls/${id}/scrape?manual=true`),
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["reviews", id] });
      toast({ title: "Scraping started", description: r?.message ?? "Review scraping started." });
    },
    onError: (e) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  if (businessError && !data) {
    return (
      <Layout>
        <div className="mx-auto max-w-6xl px-6 py-8"><LoadError what="this business" onRetry={() => refetchBusinesses()} /></div>
      </Layout>
    );
  }

  if (isLoading) {
    return (
      <Layout>
        <div className="container mx-auto px-4 py-8">
          <div className="h-40 animate-pulse rounded bg-gray-100" />
        </div>
      </Layout>
    );
  }

  if (!business) {
    return (
      <Layout>
        <div className="mx-auto max-w-6xl px-6 py-8">
          <Link href="/reviews" className="text-sm text-gray-500 hover:text-gray-900">← Businesses</Link>
          <p className="mt-6 text-gray-500">This business could not be found.</p>
        </div>
      </Layout>
    );
  }

  const address = readableAddress(business.url);
  const sourceLabel = business.source === "google" ? "Google Maps" : "Facebook";

  return (
    <Layout>
      <div className="mx-auto max-w-6xl px-6 py-8 space-y-6">
        {/* Breadcrumb */}
        <nav className="flex items-center gap-1.5 text-sm text-gray-500">
          <Link href="/reviews" className="hover:text-gray-900">Businesses</Link>
          <span className="text-gray-300">/</span>
          <span className="font-medium text-gray-900">{titleCaseName(business.name)}</span>
        </nav>

        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-500">
              <MapPin className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight text-gray-900">{titleCaseName(business.name)}</h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-gray-500">
                {address && <span>{address}</span>}
                <a href={business.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-medium text-blue-600 hover:text-blue-700">
                  {sourceLabel} <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil className="mr-2 h-4 w-4" /> Edit
            </Button>
            <Button onClick={() => scrapeMutation.mutate()} disabled={scrapeMutation.isPending} className="bg-gray-900 text-white hover:bg-gray-800">
              {scrapeMutation.isPending ? <Loader className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
              Fetch reviews
            </Button>
          </div>
        </div>

        {/* Contact */}
        {(business.details?.firstName || business.details?.lastName || business.details?.email || business.details?.phone) && (
          <section className="rounded-2xl border border-gray-200 bg-white p-6">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-400">Contact</h2>
            <div className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">
              {(business.details.firstName || business.details.lastName) && (
                <Detail label="Name" value={[business.details.firstName, business.details.lastName].filter(Boolean).join(" ")} />
              )}
              {business.details.email && <Detail label="Email" value={business.details.email} />}
              {business.details.phone && <Detail label="Mobile" value={business.details.phone} />}
            </div>
          </section>
        )}

        {/* Scraped reviews */}
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
              Scraped reviews
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-500">{reviews.length}</span>
            </h2>
            <div className="flex gap-2">
              {/* Hidden behind SERVICE_FILTER_UI until the filter is ready for clients. */}
              {SERVICE_FILTER_UI && (
                <Button variant="outline" size="sm" onClick={() => retagMutation.mutate()} disabled={retagMutation.isPending || reviews.length === 0} title="Run the service rules over the stored reviews again">
                  {retagMutation.isPending ? <Loader className="mr-2 h-3.5 w-3.5 animate-spin" /> : <Tag className="mr-2 h-3.5 w-3.5" />} Re-tag reviews
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => scrapeMutation.mutate()} disabled={scrapeMutation.isPending}>
                <RefreshCcw className="mr-2 h-3.5 w-3.5" /> Recrawl
              </Button>
            </div>
          </div>
          {missingCount > 0 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
                <span>
                  {missingCount === 1 ? "1 review is" : `${missingCount} reviews are`} no longer on {sourceLabel}: the reviewer deleted{" "}
                  {missingCount === 1 ? "it" : "them"}, or {sourceLabel} hid {missingCount === 1 ? "it" : "them"}. {missingCount === 1 ? "It still shows" : "They still show"} in
                  widgets. Delete {missingCount === 1 ? "it" : "any"} you no longer want shown.
                </span>
              </p>
              <Button variant="outline" size="sm" className="border-amber-300 bg-white" onClick={() => setOnlyMissing((v) => !v)} aria-pressed={onlyMissing}>
                {onlyMissing ? "Show all reviews" : `Show ${missingCount === 1 ? "it" : "only these"}`}
              </Button>
            </div>
          )}
          {SERVICE_FILTER_UI && reviews.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Filter reviews by service">
              {[
                { key: "all", label: "All", count: reviews.length },
                ...services
                  .filter((s) => (serviceCounts.counts[s.key] ?? 0) > 0)
                  .map((s) => ({ key: s.key, label: s.label, count: serviceCounts.counts[s.key] })),
                { key: "general", label: "General", count: serviceCounts.general },
              ].map((pill) => {
                const active = serviceFilter === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setServiceFilter(pill.key)}
                    aria-pressed={active}
                    className={`rounded-full border px-3 py-1 text-sm transition-colors ${active ? "border-gray-900 bg-gray-900 text-white" : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"}`}
                  >
                    {pill.label} <span className={active ? "text-gray-300" : "text-gray-400"}>{pill.count}</span>
                  </button>
                );
              })}
            </div>
          )}
          {reviewsError ? (
            <LoadError what="the reviews" onRetry={() => refetchReviews()} />
          ) : reviews.length === 0 && !reviewsLoading ? (
            <div className="rounded-2xl border border-gray-200 bg-white py-16 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-gray-100 text-gray-400">
                <MessageSquare className="h-5 w-5" />
              </div>
              <p className="mt-3 font-medium text-gray-900">No reviews scraped yet</p>
              <p className="mt-1 text-sm text-gray-500">
                Run a crawl to pull this business&apos;s public {sourceLabel} reviews into ReviewHub.
              </p>
            </div>
          ) : (
            <ReviewTable
              reviews={filteredReviews}
              isLoading={reviewsLoading}
              urlHash={business.urlHash}
              services={SERVICE_FILTER_UI ? services : undefined}
              onReviewDeleted={() => queryClient.invalidateQueries({ queryKey: ["reviews", id] })}
              onReviewTagged={() => queryClient.invalidateQueries({ queryKey: ["reviews", id] })}
              emptyState={<div className="py-8 text-center text-gray-500">{serviceFilter === "all" ? "No reviews scraped yet." : "No reviews under this service."}</div>}
            />
          )}
        </section>
      </div>

      {/* Edit business */}
      <EditBusinessDialog business={business} open={editOpen} onOpenChange={setEditOpen} />
    </Layout>
  );
}

/** A labelled value, label above (the profile's contact layout). */
function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-gray-400">{label}</div>
      <div className="mt-0.5 text-sm font-medium text-gray-900">{value}</div>
    </div>
  );
}

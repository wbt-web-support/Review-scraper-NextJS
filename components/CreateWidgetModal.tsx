import { useState, useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "../components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { useToast } from "../hooks/use-toast";
import { apiRequest } from "../lib/queryClient";
import { IBusinessUrlDisplay } from "@/lib/storage";
import { IWidget } from "./WidgetCard";
import { ReviewsApiPanel } from "./ReviewsApiPanel";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import {
  Plus,
  Edit3,
  Eye,
  Code2,
  Sparkles,
  Settings,
  Grid3X3,
  List,
  LayoutGrid,
  RectangleGoggles,
  Columns,
  Star,
  Copy,
  Check,
  Monitor,
  Smartphone,
  Tablet,
  RectangleEllipsis,
  Video,
  RefreshCw,
  ExternalLink,
  GalleryVertical,
  MoveVertical,
  MoveHorizontal,
  Type,
  BadgeCheck,
  type LucideIcon
} from "lucide-react";
import { DEFAULT_TEXT, renderText, type TextSource } from "@/lib/textLayout";
import { servicesFor, type ServiceCategory, SERVICE_FILTER_UI } from "@/lib/reviewCategories";
import { slugify } from "@vrm/lib/tenants/slug";
import { normalizeRootDomain, reviewHostFor } from "@vrm/lib/domains/domain";
import { suggestPassword } from "@vrm/lib/tenants/password";

interface CreateWidgetModalProps {
  isOpen: boolean;
  onClose: () => void;
  onWidgetCreated: (widget: IWidget) => void;
  businessUrls: IBusinessUrlDisplay[];
  isLoadingBusinessUrls: boolean;
  widget?: IWidget | null;
  mode: 'create' | 'edit';
  initialTab?: 'create' | 'preview' | 'embed';
}

export type WidgetLayout =
  | "grid"
  | "carousel"
  | "list"
  | "masonry"
  | "badge"
  | "bar"
  | "wall"
  | "text"
  | "summary"
  | "logo"
  | "video";

export interface FormValues {
  name: string;
  businessUrlId: string;
  layout: WidgetLayout;
  minRating: number;
  showRatings: boolean;
  showDates: boolean;
  showProfilePictures: boolean;
  themeColor: string;
  initialReviewCount: number;
}

/**
 * What a Video Reviews widget needs instead of a business URL.
 *
 * These are the Video Review Manager's tenant fields, mirroring CreateTenantSchema
 * in vrm/lib/tenants/actions.ts. Creating one of these widgets provisions a real
 * tenant: their collection page, subdomain, embed key, and their own login.
 */
export interface VideoFormValues {
  name: string;
  contactEmail: string;
  contactPhone: string;
  brandColor: string;
  rootDomain: string;
  logoUrl: string;
  adminPassword: string;
}

const emptyVideoForm = (): VideoFormValues => ({
  name: "",
  contactEmail: "",
  contactPhone: "",
  brandColor: "#8A9A5B",
  rootDomain: "",
  logoUrl: "",
  adminPassword: suggestPassword(),
});

// Version query used in widget bundle URLs so browsers/CDNs can cache between deployments.
// Bump NEXT_PUBLIC_WIDGET_VERSION (or this default) when you need to invalidate caches.
const WIDGET_VERSION =
  process.env.NEXT_PUBLIC_WIDGET_VERSION ?? "2";

// Map layout to the correct widget file
const widgetFileFor = (layout: string) => {
  switch (layout) {
    case 'bar':
      return 'widget-bar.js';
    case 'grid':
      return 'widget-grid.js';
    case 'list':
      return 'widget-list.js';
    case 'masonry':
      return 'widget-masonry.js';
    case 'badge':
      return 'widget-badge.js';
    case 'wall':
      return 'widget-wall.js';
    case 'text':
      return 'widget-text.js';
    case 'summary':
      return 'widget-summary.js';
    case 'logo':
      return 'widget-logo.js';
    case 'carousel':
    default:
      return 'widget.js';
  }
};

/**
 * How the Wall layout scrolls. These travel in the embed snippet as data-* attributes,
 * the same way data-layout does, so nothing is saved: the copied code is the setting.
 * public/widget-wall.js reads them.
 */
export interface WallSettings {
  direction: "vertical" | "horizontal";
  columns: number;
  rows: number;
  speed: "slow" | "normal" | "fast";
  theme: "light" | "dark";
}

const DEFAULT_WALL_SETTINGS: WallSettings = {
  direction: "vertical",
  columns: 3,
  rows: 2,
  speed: "normal",
  theme: "light",
};

/** Vertical walls need a fixed height to scroll inside. Same default as widget-wall.js. */
const WALL_HEIGHT = 600;

/** The wall's data-* attributes, one per line, lined up under data-layout in the snippet. */
const wallEmbedAttributes = (wall: WallSettings) => {
  const lanes = wall.direction === "vertical"
    ? { columns: wall.columns, height: WALL_HEIGHT }
    : { rows: wall.rows };
  return Object.entries({ direction: wall.direction, ...lanes, speed: wall.speed, theme: wall.theme })
    .map(([name, value]) => `\n        data-${name}="${value}"`)
    .join("");
};

interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  icon?: LucideIcon;
}

const Segmented = <T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: SegmentedOption<T>[];
  onChange: (value: T) => void;
}) => (
  <div>
    <Label className="text-sm font-medium text-gray-700">{label}</Label>
    <div className="mt-1.5 flex rounded-lg border border-gray-200 bg-gray-50 p-1">
      {options.map((option) => {
        const IconComponent = option.icon;
        const isActive = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={isActive}
            onClick={() => onChange(option.value)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors ${isActive
              ? 'bg-white text-blue-700 shadow-sm ring-1 ring-blue-200'
              : 'text-gray-600 hover:text-gray-900'
              }`}
          >
            {IconComponent && <IconComponent className="h-4 w-4" />}
            {option.label}
          </button>
        );
      })}
    </div>
  </div>
);

const laneOptions = (max: number): SegmentedOption<number>[] =>
  Array.from({ length: max }, (_, i) => ({ value: i + 1, label: String(i + 1) }));

// Declared outside CreateWidgetModal so it keeps its identity across renders: the
// modal's own inner components (LayoutSelector, PreviewFrame) remount on every change.
const WallLayoutControls = ({
  value,
  onChange,
}: {
  value: WallSettings;
  onChange: (value: WallSettings) => void;
}) => {
  const isVertical = value.direction === "vertical";
  const update = (patch: Partial<WallSettings>) => onChange({ ...value, ...patch });

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-4">
        <h4 className="font-semibold text-gray-900">Wall Settings</h4>
        <p className="text-sm text-gray-500">
          Pauses on hover. Narrow screens show fewer columns so cards stay readable.
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Segmented
          label="Scroll Direction"
          value={value.direction}
          options={[
            { value: "vertical", label: "Vertical", icon: MoveVertical },
            { value: "horizontal", label: "Horizontal", icon: MoveHorizontal },
          ]}
          onChange={(direction) => update({ direction })}
        />
        <Segmented
          label={isVertical ? "Columns" : "Rows"}
          value={isVertical ? value.columns : value.rows}
          options={laneOptions(isVertical ? 6 : 4)}
          onChange={(count) => update(isVertical ? { columns: count } : { rows: count })}
        />
        <Segmented
          label="Speed"
          value={value.speed}
          options={[
            { value: "slow", label: "Slow" },
            { value: "normal", label: "Normal" },
            { value: "fast", label: "Fast" },
          ]}
          onChange={(speed) => update({ speed })}
        />
        <Segmented
          label="Card Style"
          value={value.theme}
          options={[
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
          onChange={(theme) => update({ theme })}
        />
      </div>
    </div>
  );
};

/** For the Text layout's snippet: its wording sits inside an HTML attribute and a span. */
const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** What the Text layout needs to show its real line: from the widget's own public feed. */
interface TextStats {
  count: number | null;
  rating: unknown;
  source: TextSource;
}

// Outside CreateWidgetModal, like WallLayoutControls, so it keeps its identity. It
// holds its own draft and reports a pause in typing, not every key: each report
// redraws the preview, and the preview reloads its frame when it redraws.
const TextLayoutControls = ({
  value,
  onChange,
  source,
  stats,
}: {
  value: string;
  onChange: (value: string) => void;
  source: TextSource;
  stats: TextStats | null;
}) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  useEffect(() => {
    if (draft === value) return;
    const t = setTimeout(() => onChange(draft), 500);
    return () => clearTimeout(t);
  }, [draft, value, onChange]);

  const fallback = DEFAULT_TEXT[source];
  const sample = stats ? renderText(draft.trim() || fallback, stats) : null;

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-3">
        <h4 className="font-semibold text-gray-900">Text Settings</h4>
        <p className="text-sm text-gray-500">
          {"{count} and {rating} are filled in with the real numbers. The text takes the page's own font and colour."}
        </p>
      </div>
      <Label htmlFor="textTemplate" className="text-sm font-medium text-gray-700">Wording</Label>
      <div className="mt-1.5 flex gap-2">
        <Input
          id="textTemplate"
          value={draft}
          maxLength={160}
          placeholder={fallback}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => { if (draft !== value) onChange(draft); }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-10 shrink-0"
          disabled={!draft.trim() || draft.trim() === fallback}
          onClick={() => { setDraft(""); onChange(""); }}
        >
          Use default
        </Button>
      </div>
      <p className="mt-2 text-sm text-gray-600">
        Reads now:{" "}
        <span className="font-medium text-gray-900">
          {sample ?? (stats ? "shown once this business has reviews" : "save the widget to see its real numbers")}
        </span>
      </p>
      <p className="mt-1 text-xs text-gray-500">
        The count is the business&apos;s real review count, the same number the Badge and Bar layouts show.
      </p>
    </div>
  );
};

/**
 * The service filter for the layouts that list reviews. Like the wall's settings
 * it travels in the snippet as data-* attributes (public/widget-*.js read them),
 * so nothing is saved: one widget can be pinned to the boiler reviews on the
 * boiler page and offer every service on the home page.
 */
export interface ServiceFilterSettings {
  /** A service key to pin the embed to, or "" for every service. */
  category: string;
  /** Adds the All / service buttons above the reviews. */
  visitorFilter: boolean;
}

const DEFAULT_SERVICE_FILTER: ServiceFilterSettings = { category: "", visitorFilter: false };

/** The layouts that list reviews, and so can be filtered by service. */
const FILTERABLE_LAYOUTS: readonly string[] = ["grid", "list", "carousel", "masonry", "wall"];
// Hidden behind SERVICE_FILTER_UI until the filter is ready for clients.
const isFilterableLayout = (layout: string) => SERVICE_FILTER_UI && FILTERABLE_LAYOUTS.includes(layout);

/** The filter's data-* attributes, one per line, lined up under data-layout in the snippet. */
const serviceFilterEmbedAttributes = (filter: ServiceFilterSettings) => {
  const attributes: [string, string][] = [];
  if (filter.category) attributes.push(["category", filter.category]);
  if (filter.visitorFilter) attributes.push(["category-filter", "true"]);
  return attributes.map(([name, value]) => `\n        data-${name}="${escapeHtml(value)}"`).join("");
};

// Outside CreateWidgetModal so it keeps its identity (see WallLayoutControls).
const ServiceFilterControls = ({
  value,
  services,
  onChange,
}: {
  value: ServiceFilterSettings;
  services: ServiceCategory[];
  onChange: (value: ServiceFilterSettings) => void;
}) => (
  <div className="bg-white border border-gray-200 rounded-xl p-4">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-4">
      <h4 className="font-semibold text-gray-900">Service Filter</h4>
      <p className="text-sm text-gray-500">
        Show one service&apos;s reviews, or let visitors pick. It lives in the snippet, so the same widget can differ per page.
      </p>
    </div>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div>
        <Label htmlFor="serviceFilterCategory" className="text-sm font-medium text-gray-700">Show reviews for</Label>
        <Select
          value={value.category || "all"}
          onValueChange={(category) => onChange({ ...value, category: category === "all" ? "" : category })}
        >
          <SelectTrigger id="serviceFilterCategory" className="mt-1.5">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All services</SelectItem>
            {services.map((service) => (
              <SelectItem key={service.key} value={service.key}>{service.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="mt-1.5 text-xs text-gray-500">
          {services.length === 0
            ? "This business has no services set up. Edit the business to add them."
            : "Reviews that mention no service are shown with every service."}
        </p>
      </div>
      <div>
        <Label htmlFor="serviceFilterVisitor" className="text-sm font-medium text-gray-700">Let visitors filter by service</Label>
        <div className="mt-1.5 flex h-10 items-center gap-3">
          <Switch
            id="serviceFilterVisitor"
            checked={value.visitorFilter}
            onCheckedChange={(visitorFilter) => onChange({ ...value, visitorFilter })}
          />
          <span className="text-sm text-gray-600">{value.visitorFilter ? "On" : "Off"}</span>
        </div>
        <p className="mt-1.5 text-xs text-gray-500">
          Adds All / service buttons above the reviews. Reviews that mention no service show under every button.
        </p>
      </div>
    </div>
  </div>
);

/**
 * The shadow every layout draws behind its cards and boxes. On unless turned off, so a
 * widget already on a site looks exactly as it did. Like the wall's settings it travels
 * in the snippet (data-shadow="off"), so one widget can be flat on one page and shadowed
 * on another; public/widget-*.js read it. The Text layout has no shadow, and a video
 * widget is drawn by its own bundle.
 */
const hasShadowOption = (layout: string) => layout !== "text" && layout !== "video";

// Outside CreateWidgetModal so it keeps its identity (see WallLayoutControls).
const ShadowControl = ({ value, onChange }: { value: boolean; onChange: (value: boolean) => void }) => (
  <div
    className="flex w-fit items-center gap-3 rounded-lg border border-gray-200 bg-white px-3 py-1.5"
    title='Off gives a flat look. It adds data-shadow="off" to the code, so the same widget can differ per page.'
  >
    <Label htmlFor="widgetBackgroundShadow" className="text-sm font-medium text-gray-700">Background shadow</Label>
    <Switch id="widgetBackgroundShadow" checked={value} onCheckedChange={onChange} />
    <span className="w-6 text-xs text-gray-500">{value ? "On" : "Off"}</span>
  </div>
);

/** The Summary layout's settings. Like the wall's, they travel in the snippet. */
export interface SummarySettings {
  size: "small" | "medium" | "large";
  caption: string;
}

const DEFAULT_SUMMARY_SETTINGS: SummarySettings = { size: "medium", caption: "" };

// Outside CreateWidgetModal so it keeps its identity (see WallLayoutControls). The
// caption keeps its own draft and reports a pause in typing, not every key.
const SummaryLayoutControls = ({
  value,
  onChange,
}: {
  value: SummarySettings;
  onChange: (value: SummarySettings) => void;
}) => {
  const [caption, setCaption] = useState(value.caption);
  useEffect(() => { setCaption(value.caption); }, [value.caption]);
  useEffect(() => {
    if (caption === value.caption) return;
    const t = setTimeout(() => onChange({ ...value, caption }), 500);
    return () => clearTimeout(t);
  }, [caption, value, onChange]);

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-4">
        <h4 className="font-semibold text-gray-900">Summary Settings</h4>
        <p className="text-sm text-gray-500">
          The real review count and rating. Google shows its stars; Facebook, the share who recommend.
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Segmented
          label="Size"
          value={value.size}
          options={[
            { value: "small", label: "Small" },
            { value: "medium", label: "Medium" },
            { value: "large", label: "Large" },
          ]}
          onChange={(size) => onChange({ ...value, size })}
        />
        <div>
          <Label htmlFor="summaryCaption" className="text-sm font-medium text-gray-700">Line underneath (optional)</Label>
          <Input
            id="summaryCaption"
            className="mt-1.5"
            value={caption}
            maxLength={80}
            placeholder="Local heating experts"
            onChange={(e) => setCaption(e.target.value)}
            onBlur={() => { if (caption !== value.caption) onChange({ ...value, caption }); }}
          />
        </div>
      </div>
    </div>
  );
};

/** What the preview can be seen on: a phone, a tablet, and the editor's full width. */
const PREVIEW_DEVICES = [
  { value: "desktop", label: "Desktop", icon: Monitor, width: null },
  { value: "tablet", label: "Tablet", icon: Tablet, width: 768 },
  { value: "mobile", label: "Mobile", icon: Smartphone, width: 375 },
] as const;
type PreviewDevice = (typeof PREVIEW_DEVICES)[number]["value"];

const CreateWidgetModal = ({
  isOpen,
  onClose,
  onWidgetCreated,
  businessUrls,
  isLoadingBusinessUrls,
  widget,
  mode,
  initialTab = 'create'
}: CreateWidgetModalProps) => {
  const [activeTab, setActiveTab] = useState<"create" | "preview" | "embed">("create");
  const [selectedLayout, setSelectedLayout] = useState<WidgetLayout>("grid");
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [videoForm, setVideoForm] = useState<VideoFormValues>(emptyVideoForm);
  const [wallSettings, setWallSettings] = useState<WallSettings>(DEFAULT_WALL_SETTINGS);
  const [serviceFilter, setServiceFilter] = useState<ServiceFilterSettings>(DEFAULT_SERVICE_FILTER);
  // The background shadow is on unless the snippet says data-shadow="off".
  const [backgroundShadow, setBackgroundShadow] = useState(true);
  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>("desktop");
  const [summarySettings, setSummarySettings] = useState<SummarySettings>(DEFAULT_SUMMARY_SETTINGS);
  const [logoSize, setLogoSize] = useState<SummarySettings["size"]>("medium");
  // The Text layout's wording. Empty means the default for the business's platform.
  // Like the wall's settings it travels in the snippet (data-text), so every pasted
  // spot keeps its own wording.
  const [textTemplate, setTextTemplate] = useState("");
  const [textStats, setTextStats] = useState<TextStats | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState<FormValues>({
    name: "",
    businessUrlId: "",
    minRating: 1,
    showRatings: true,
    showDates: true,
    showProfilePictures: true,
    themeColor: "#000000", // Default to black
    initialReviewCount: 12,
    layout: "grid",
  });

  // Reset form when modal opens/closes or mode changes
  useEffect(() => {
    if (isOpen) {
      if (mode === 'edit' && widget) {
        setFormData({
          name: widget.name,
          businessUrlId: widget.businessUrlId?.toString() || "",
          minRating: widget.minRating || 1,
          showRatings: widget.showRatings ?? true,
          showDates: widget.showDates ?? true,
          showProfilePictures: widget.showProfilePictures ?? true,
          themeColor: widget.themeColor || "#000000",
          initialReviewCount: widget.initialReviewCount || 12,
          layout: widget.type || "grid",
        });
        setSelectedLayout(widget.type || "grid");
        // A tenant is provisioned once and then managed in the video app, so editing
        // only ever exposes the widget's own name and colour. Seed the rest from the
        // widget so nothing renders blank.
        setVideoForm({
          ...emptyVideoForm(),
          name: widget.name,
          brandColor: widget.themeColor || "#8A9A5B",
        });
      } else {
        setFormData({
          name: "",
          businessUrlId: "",
          minRating: 2, // Default to "recommended only" which works for both Google (2+ stars) and Facebook
          showRatings: true,
          showDates: true,
          showProfilePictures: true,
          themeColor: "#000000",
          initialReviewCount: 12,
          layout: "grid",
        });
        setSelectedLayout("grid");
        setVideoForm(emptyVideoForm());
      }
      setWallSettings(DEFAULT_WALL_SETTINGS);
      setServiceFilter(DEFAULT_SERVICE_FILTER);
      setBackgroundShadow(true);
      setPreviewDevice("desktop");
      setSummarySettings(DEFAULT_SUMMARY_SETTINGS);
      setLogoSize("medium");
      setTextTemplate("");
      setActiveTab(initialTab);
    }
  }, [isOpen, mode, widget, initialTab]);

  // The services the filter can offer: the chosen business's own list, else the defaults.
  const selectedBusinessServices = servicesFor(businessUrls.find((url) => url._id === formData.businessUrlId));
  const selectedBusinessServiceKeys = selectedBusinessServices.map((service) => service.key).join(",");

  // The filter belongs to the list-style layouts and to the chosen business: a
  // service picked for one business means nothing on another.
  useEffect(() => {
    if (!isFilterableLayout(selectedLayout)) {
      setServiceFilter(DEFAULT_SERVICE_FILTER);
      return;
    }
    const keys = selectedBusinessServiceKeys.split(",");
    setServiceFilter((current) =>
      current.category && !keys.includes(current.category) ? { ...current, category: "" } : current,
    );
  }, [selectedLayout, selectedBusinessServiceKeys]);

  // The Text layout quotes the real numbers, so fetch them once it is picked: the
  // same public feed, and the same count and rating, the widget itself will use.
  const textWidgetId = isOpen && mode === 'edit' && widget && widget.type !== 'video' && selectedLayout === 'text' ? String(widget._id) : null;
  useEffect(() => {
    if (!textWidgetId) return;
    let live = true;
    // nocache: the editor reads the database itself, never a saved copy.
    fetch(`/api/public/widget-data/${textWidgetId}?limit=1&nocache=true`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!live || !data) return;
        setTextStats({
          count: typeof data.allReviews?.count === 'number' ? data.allReviews.count : typeof data.totalReviewCount === 'number' ? data.totalReviewCount : null,
          rating: data.allReviews?.rating ?? data.averageRating,
          source: data.widgetSettings?.businessUrl?.source === 'facebook' ? 'facebook' : 'google',
        });
      })
      .catch(() => {});
    return () => { live = false; };
  }, [textWidgetId]);

  const createMutation = useMutation<IWidget, Error, any>({
    mutationFn: async (data) => {
      const payload = {
        ...data,
        type: selectedLayout, // Use the selected layout from preview/embed tabs
      };
      return apiRequest<IWidget>("POST", "/api/widgets", payload);
    },
    onSuccess: (createdWidget) => {
      queryClient.invalidateQueries({ queryKey: ["widgets"] });
      queryClient.invalidateQueries({ queryKey: ["dashboardStats"] });
      toast({
        title: "Widget Created Successfully!",
        description: `${createdWidget.name} has been created and is ready to embed.`,
        variant: "default",
      });
      onWidgetCreated(createdWidget);
      setActiveTab("embed"); // Automatically switch to embed tab
    },
    onError: (error: Error) => {
      toast({
        title: "Creation Failed",
        description: error.message || "Failed to create widget.",
        variant: "destructive",
      });
    },
  });

  const updateMutation = useMutation<IWidget, Error, any>({
    mutationFn: async (data) => {
      if (!widget?._id) throw new Error("Widget ID is required for update");
      const payload = {
        ...data,
        type: selectedLayout, // Use the selected layout from preview/embed tabs
      };
      return apiRequest<IWidget>("PUT", `/api/widgets/${widget._id}`, payload);
    },
    onSuccess: (updatedWidget) => {
      queryClient.invalidateQueries({ queryKey: ["widgets"] });
      queryClient.invalidateQueries({ queryKey: ["dashboardStats"] });
      toast({
        title: "Widget Updated Successfully!",
        description: `${updatedWidget.name} has been updated.`,
        variant: "default",
      });
      onWidgetCreated(updatedWidget);
      setActiveTab("preview"); // Switch to preview to see changes
    },
    onError: (error: Error) => {
      toast({
        title: "Update Failed",
        description: error.message || "Failed to update widget.",
        variant: "destructive",
      });
    },
  });

  const isVideo = selectedLayout === 'video';

  /** Live preview of the tenant URLs, the same way the video app's dialog does it. */
  const videoSlug = slugify(videoForm.name);
  const videoRoot = normalizeRootDomain(videoForm.rootDomain);
  const videoReviewHost = videoRoot ? reviewHostFor(videoRoot) : null;

  const handleSubmit = () => {
    // A video widget provisions a tenant instead of pointing at a scraped business
    // URL, so none of the checks below apply to it.
    if (isVideo) {
      if (mode === 'edit') {
        // Only the widget's own fields are editable once the tenant exists.
        updateMutation.mutate({
          name: videoForm.name.trim(),
          themeColor: videoForm.brandColor,
        });
        return;
      }

      if (!videoForm.name.trim()) {
        toast({
          title: "Validation Error",
          description: "Business name is required.",
          variant: "destructive",
        });
        return;
      }
      if (!videoForm.contactEmail.trim()) {
        toast({
          title: "Validation Error",
          description: "A business email is required -- it is their login.",
          variant: "destructive",
        });
        return;
      }
      if (videoForm.adminPassword.length < 8) {
        toast({
          title: "Validation Error",
          description: "The temporary password must be at least 8 characters.",
          variant: "destructive",
        });
        return;
      }

      createMutation.mutate({
        name: videoForm.name.trim(),
        contactEmail: videoForm.contactEmail.trim(),
        contactPhone: videoForm.contactPhone.trim(),
        brandColor: videoForm.brandColor,
        rootDomain: videoForm.rootDomain.trim(),
        logoUrl: videoForm.logoUrl.trim(),
        adminPassword: videoForm.adminPassword,
      });
      return;
    }


    if (!formData.name.trim()) {
      toast({
        title: "Validation Error",
        description: "Widget name is required.",
        variant: "destructive",
      });
      return;
    }

    if (!formData.businessUrlId) {
      toast({
        title: "Validation Error",
        description: "Please select a business URL.",
        variant: "destructive",
      });
      return;
    }

    // Check selected business URL details
    const selectedBusinessUrl = businessUrls.find(url => url._id === formData.businessUrlId);

    const submitData = {
      name: formData.name.trim(),
      businessUrlId: formData.businessUrlId,
      minRating: formData.minRating,
      showRatings: formData.showRatings,
      showDates: formData.showDates,
      showProfilePictures: formData.showProfilePictures,
      themeColor: formData.themeColor,
      initialReviewCount: formData.initialReviewCount,
    };


    if (mode === 'edit') {
      updateMutation.mutate(submitData);
    } else {
      createMutation.mutate(submitData);
    }
  };

  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  // Generate embed codes
  const domain = typeof window !== 'undefined'
    ? window.location.origin
    : process.env.NEXT_PUBLIC_APP_URL || 'https://your-app-domain.com';

  const widgetId = mode === 'edit' && widget ? widget._id : "YOUR_WIDGET_ID";

  const textSource: TextSource = textStats?.source
    ?? (businessUrls.find((url) => url._id === formData.businessUrlId)?.source === 'facebook' ? 'facebook' : 'google');

  const generateEmbedCode = (layout: string) => {
    // Only written when it is off: a snippet without it keeps the shadow, as every one always has.
    const shadowOff = !backgroundShadow && hasShadowOption(layout);
    // One line of text for WordPress and page builders: a span (it sits inside a
    // heading or a sentence) that already reads correctly, and a script that keeps
    // its numbers current. See public/widget-text.js.
    // One compact block: logo, stars, count, label. Its box carries the settings;
    // the script fills it in. See public/widget-summary.js.
    if (layout === 'summary') {
      const caption = summarySettings.caption.trim();
      return `<div id="reviewhub-summary-${widgetId}" class="reviewhub-summary" data-reviewhub-summary="${widgetId}" data-size="${summarySettings.size}"${caption ? ` data-caption="${escapeHtml(caption)}"` : ''}${shadowOff ? ' data-shadow="off"' : ''}></div>
<script async src="${domain}/${widgetFileFor(layout)}?v=${WIDGET_VERSION}"></script>`;
    }

    // The platform's wordmark over "Reviews" and its stars; opens the reviews sidebar.
    // See public/widget-logo.js.
    if (layout === 'logo') {
      return `<div id="reviewhub-logo-${widgetId}" class="reviewhub-logo" data-reviewhub-logo="${widgetId}" data-size="${logoSize}"${shadowOff ? ' data-shadow="off"' : ''}></div>
<script async src="${domain}/${widgetFileFor(layout)}?v=${WIDGET_VERSION}"></script>`;
    }

    if (layout === 'text') {
      const template = textTemplate.trim() || DEFAULT_TEXT[textSource];
      const now = textStats ? renderText(template, textStats) : null;
      // An id and classes to style it by: #reviewhub-text-<id> / .reviewhub-text, and
      // .reviewhub-text-star on each star, here and in what the script paints.
      const shown = escapeHtml(now ?? '').replace(/★/g, '<span class="reviewhub-text-star">★</span>');
      return `<span id="reviewhub-text-${widgetId}" class="reviewhub-text" data-reviewhub-text="${widgetId}" data-text="${escapeHtml(template)}">${shown}</span>
<script async src="${domain}/${widgetFileFor(layout)}?v=${WIDGET_VERSION}"></script>`;
    }

    // A video widget is served by the Video Review Manager's own bundle, keyed by the
    // tenant's embed key rather than by a Mongo widget id. See public/w.js -- the
    // attribute is data-tenant, and it renders everything inside a shadow root.
    if (layout === 'video') {
      const embedKey = widget?.video?.embedKey;
      if (!embedKey) {
        return `<!-- Create the widget first to get its embed key. -->`;
      }
      return `<script src="${domain}/w.js" data-tenant="${embedKey}" async></script>`;
    }

    // Use different attribute for carousel to avoid conflicts with other widgets
    const widgetIdAttribute = layout === 'carousel' ? 'data-reviewhub-widget-id' : 'data-widget-id';

    // A container id of its own per widget, so two widgets pasted on one page each
    // find their own box. (Every snippet used to say "reviewhub-widget", so the second
    // widget drew over the first.) Snippets already on client sites keep working:
    // the scripts use whatever id the snippet names.
    const containerId = mode === 'edit' && widget ? `reviewhub-${widget._id}` : 'reviewhub-widget';

    return `<div id="${containerId}"></div>
<script async fetchpriority="high"
        src="${domain}/${widgetFileFor(layout)}?v=${WIDGET_VERSION}"
        ${widgetIdAttribute}="${widgetId}"
        data-layout="${layout}"${layout === 'wall' ? wallEmbedAttributes(wallSettings) : ''}${isFilterableLayout(layout) ? serviceFilterEmbedAttributes(serviceFilter) : ''}${shadowOff ? '\n        data-shadow="off"' : ''}
        data-container-id="${containerId}">
</script>`;
  };

  // Handle copy to clipboard
  const handleCopyCode = (code: string) => {
    navigator.clipboard.writeText(code)
      .then(() => {
        setCopiedCode(selectedLayout);
        setTimeout(() => setCopiedCode(null), 2000);
        toast({
          title: "Copied Successfully!",
          description: "Embed code copied to clipboard.",
          variant: "default",
        });
      })
      .catch((err) => {
        console.error("Copy failed:", err);
        toast({
          title: "Copy Failed",
          description: "Could not copy code. Please try again.",
          variant: "destructive",
        });
      });
  };

  const layoutOptions = [
    { value: "grid", label: "Grid", icon: Grid3X3, description: "Responsive grid layout" },
    { value: "list", label: "List", icon: List, description: "Vertical list layout" },
    { value: "carousel", label: "Carousel", icon: LayoutGrid, description: "Horizontal scrolling" },
    { value: "masonry", label: "Masonry", icon: Columns, description: "Pinterest-style layout" },
    { value: "badge", label: "Badge", icon: Star, description: "Compact rating badge" },
    { value: "bar", label: "Bar", icon: RectangleEllipsis, description: "Horizontal rating bar" },
    { value: "wall", label: "Wall", icon: GalleryVertical, description: "Auto-scrolling columns" },
    { value: "text", label: "Text", icon: Type, description: "One line of text for any page" },
    { value: "summary", label: "Summary", icon: BadgeCheck, description: "Logo, stars and count, compact" },
    { value: "logo", label: "Logo Badge", icon: Star, description: "Google logo with stars; opens a reviews sidebar" },
    // Video reviews are set up under Businesses (/reviews), not as a widget here.
  ];

  /**
   * The Video Reviews form.
   *
   * These are the Video Review Manager's tenant fields, and creating the widget
   * provisions the real thing: their collection page, their subdomain, their embed
   * key, and their login. That is why it asks for an email and a password when no
   * other widget type does -- you are setting up a client account, not configuring
   * a view over reviews we already hold.
   */
  const VideoTenantForm = () => {
    // Once the tenant exists, its email, domain and login are managed in the video
    // app -- changing them here would mean re-provisioning. Only the widget's own
    // name and colour stay editable.
    if (mode === 'edit') {
      return (
        <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-4">
          <h3 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
            <Video className="w-5 h-5 text-blue-600" />
            Video Reviews
          </h3>

          <div className="flex gap-4">
            <div className="w-1/2">
              <Label htmlFor="video-name" className="text-sm font-medium text-gray-700">
                Widget Name *
              </Label>
              <Input
                id="video-name"
                type="text"
                value={videoForm.name}
                onChange={(e) => setVideoForm(prev => ({ ...prev, name: e.target.value }))}
                className="mt-1"
              />
            </div>
            <div className="w-1/2">
              <Label htmlFor="video-color-edit" className="text-sm font-medium text-gray-700">
                Brand Colour
              </Label>
              <div className="mt-1 flex items-center gap-2">
                <input
                  id="video-color-edit"
                  type="color"
                  value={videoForm.brandColor}
                  onChange={(e) => setVideoForm(prev => ({ ...prev, brandColor: e.target.value }))}
                  className="h-9 w-12 shrink-0 cursor-pointer rounded-md border border-gray-200 bg-white p-1"
                />
                <span className="font-mono text-xs text-gray-500">
                  {videoForm.brandColor.toUpperCase()}
                </span>
              </div>
            </div>
          </div>

          {widget?.video && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm">
              <p className="text-gray-700">
                Collection page{" "}
                <span className="font-mono text-gray-900">/c/{widget.video.slug}</span>
              </p>
              <a
                href={`/video/admin/tenants/${widget.video.tenantId}`}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1.5 text-blue-600 hover:text-blue-700"
              >
                Manage reviews, domain and video limits
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-4">
        <div>
          <h3 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
            <Video className="w-5 h-5 text-blue-600" />
            Business Details
          </h3>
          <p className="text-sm text-gray-600 mt-1">
            Creates the collection page, embed key, subdomain, and the owner&apos;s login.
          </p>
        </div>

        <div>
          <Label htmlFor="video-name" className="text-sm font-medium text-gray-700">
            Business Name *
          </Label>
          <Input
            id="video-name"
            type="text"
            value={videoForm.name}
            onChange={(e) => setVideoForm(prev => ({ ...prev, name: e.target.value }))}
            placeholder="Acme Renewables"
            className="mt-1"
          />
        </div>

        <div className="flex gap-4">
          <div className="w-2/3">
            <Label htmlFor="video-email" className="text-sm font-medium text-gray-700">
              Business Email * <span className="font-normal text-gray-500">(this is their login)</span>
            </Label>
            <Input
              id="video-email"
              type="email"
              autoComplete="off"
              value={videoForm.contactEmail}
              onChange={(e) => setVideoForm(prev => ({ ...prev, contactEmail: e.target.value }))}
              placeholder="owner@acme.co.uk"
              className="mt-1"
            />
          </div>
          <div className="w-1/3">
            <Label htmlFor="video-phone" className="text-sm font-medium text-gray-700">
              Phone
            </Label>
            <Input
              id="video-phone"
              type="tel"
              autoComplete="off"
              value={videoForm.contactPhone}
              onChange={(e) => setVideoForm(prev => ({ ...prev, contactPhone: e.target.value }))}
              placeholder="07700 900123"
              className="mt-1"
            />
          </div>
        </div>

        <div className="flex gap-4">
          <div className="w-2/3">
            <Label htmlFor="video-password" className="text-sm font-medium text-gray-700">
              Temporary Password *
            </Label>
            <div className="mt-1 flex gap-2">
              {/* type=text on purpose: you're going to read this out to the client,
                  so hiding it behind dots helps nobody. */}
              <Input
                id="video-password"
                type="text"
                autoComplete="off"
                value={videoForm.adminPassword}
                onChange={(e) => setVideoForm(prev => ({ ...prev, adminPassword: e.target.value }))}
                className="font-mono"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => setVideoForm(prev => ({ ...prev, adminPassword: suggestPassword() }))}
                title="Generate a new password"
              >
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <div className="w-1/3">
            <Label htmlFor="video-color" className="text-sm font-medium text-gray-700">
              Brand Colour
            </Label>
            <div className="mt-1 flex items-center gap-2">
              <input
                id="video-color"
                type="color"
                value={videoForm.brandColor}
                onChange={(e) => setVideoForm(prev => ({ ...prev, brandColor: e.target.value }))}
                className="h-9 w-12 shrink-0 cursor-pointer rounded-md border border-gray-200 bg-white p-1"
              />
              <span className="font-mono text-xs text-gray-500">
                {videoForm.brandColor.toUpperCase()}
              </span>
            </div>
          </div>
        </div>

        <div className="flex gap-4">
          <div className="w-1/2">
            <Label htmlFor="video-domain" className="text-sm font-medium text-gray-700">
              Their Website <span className="font-normal text-gray-500">(optional)</span>
            </Label>
            <Input
              id="video-domain"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={videoForm.rootDomain}
              onChange={(e) => setVideoForm(prev => ({ ...prev, rootDomain: e.target.value }))}
              placeholder="njdesignpark.com"
              className="mt-1"
            />
          </div>
          <div className="w-1/2">
            <Label htmlFor="video-logo" className="text-sm font-medium text-gray-700">
              Logo URL <span className="font-normal text-gray-500">(optional)</span>
            </Label>
            <Input
              id="video-logo"
              type="url"
              value={videoForm.logoUrl}
              onChange={(e) => setVideoForm(prev => ({ ...prev, logoUrl: e.target.value }))}
              placeholder="https://…/logo.png"
              className="mt-1"
            />
          </div>
        </div>

        {videoReviewHost && (
          <p className="rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-xs text-gray-600">
            Their reviews will live at{" "}
            <span className="font-mono text-gray-900">{videoReviewHost}</span> once they
            add the DNS record. Nothing serves on that domain until it&apos;s verified.
          </p>
        )}

        {/* Preview only. The server generates the real slug and de-duplicates it, so
            this can differ (e.g. "acme-2") if the name is taken. */}
        <p className="text-xs text-gray-500">
          Collection page{" "}
          <span className="font-mono text-gray-700">/c/{videoSlug || "…"}</span> · subdomain{" "}
          <span className="font-mono text-gray-700">{videoSlug || "…"}</span> · embed key
          generated on save
        </p>
      </div>
    );
  };

  const LayoutSelector = () => (
    <div className="bg-white border border-gray-200 rounded-xl p-4 mb-6">
      <div className="flex items-center gap-4 mb-4">
        <h4 className="font-semibold text-gray-900">Layout Type</h4>
        <div className="flex items-center gap-2 text-sm text-gray-500">
          <Monitor className="w-4 h-4" />
          <Tablet className="w-4 h-4" />
          <Smartphone className="w-4 h-4" />
          Responsive on all devices
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
        {layoutOptions.map((option) => {
          const IconComponent = option.icon;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => setSelectedLayout(option.value as any)}
              className={`p-4 rounded-xl border-2 transition-all duration-200 text-center group ${selectedLayout === option.value
                ? 'border-blue-500 bg-blue-50 shadow-md'
                : 'border-gray-200 hover:border-blue-200 hover:bg-blue-25'
                }`}
            >
              <div className={`w-8 h-8 mx-auto mb-2 ${selectedLayout === option.value ? 'text-blue-600' : 'text-gray-400 group-hover:text-blue-500'
                }`}>
                <IconComponent className="w-full h-full" />
              </div>
              <div className={`font-medium text-sm ${selectedLayout === option.value ? 'text-blue-900' : 'text-gray-700'
                }`}>
                {option.label}
              </div>
              <div className={`text-xs mt-1 ${selectedLayout === option.value ? 'text-blue-600' : 'text-gray-500'
                }`}>
                {option.description}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  const PreviewFrame = () => {
    const embedCode = generateEmbedCode(selectedLayout);

    if (mode === 'create') {
      // For create mode, show a placeholder with layout info
      return (
        <div className="bg-gray-50 border border-gray-200 rounded-xl p-6">
          <div className="bg-white rounded-lg border border-gray-200 p-4 min-h-[400px] flex items-center justify-center">
            <div className="text-center text-gray-500">
              <Eye className="w-12 h-12 mx-auto mb-4 opacity-50" />
              <h4 className="font-semibold text-lg mb-2">Live Preview</h4>
              <p className="text-sm mb-4">
                Create the widget to see the live preview with your reviews.
              </p>
              <div className="mt-6 p-4 bg-blue-50 rounded-lg border border-blue-200 max-w-md mx-auto">
                <p className="text-blue-700 text-sm">
                  <strong>Preview will show:</strong> Your actual reviews from {formData.businessUrlId ? businessUrls.find(url => url._id === formData.businessUrlId)?.name || 'selected business' : 'your business'} in the {selectedLayout} layout.
                </p>
              </div>
            </div>
          </div>
        </div>
      );
    }

    // Dark wall cards are made for dark sites, so preview them on one.
    const previewBackground = selectedLayout === 'wall' && wallSettings.theme === 'dark' ? '#0B0D12' : '#f9fafb';

    // The Text layout is shown where it will live: inside a heading and inside a
    // sentence, taking each one's font and colour.
    const [textSpan, ...textScript] = embedCode.split('\n');
    const previewBody = selectedLayout === 'text'
      ? `<p style="margin:0 0 6px;font-size:12px;color:#6b7280">In a heading</p>
         <h2 style="margin:0 0 24px;font-size:28px;color:#111827">${textSpan}</h2>
         <p style="margin:0 0 6px;font-size:12px;color:#6b7280">In a sentence</p>
         <p style="margin:0;font-size:16px;color:#374151">Local homeowners trust us: ${textSpan} and counting.</p>
         ${textScript.join('\n')}`
      : embedCode;

    // For edit mode, show actual preview using embed code
    const previewHtml = `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Widget Preview</title>
        <style>
          body {
            margin: 0;
            padding: 20px;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
            background-color: ${previewBackground};
          }
          
        </style>
      </head>
      <body>
        <div class="preview-container">
          ${previewBody}
        </div>
      </body>
      </html>
    `;

    // A phone or tablet preview is the frame at that device's width, so the widget's
    // own responsive rules (columns, card sizes) apply exactly as they would there.
    const device = PREVIEW_DEVICES.find((d) => d.value === previewDevice) ?? PREVIEW_DEVICES[0];
    // The Summary and Logo Badge open the Badge's reviews sidebar when clicked, so they get the Badge's room.
    const frameHeight = selectedLayout === 'wall' ? 'h-[640px]' : selectedLayout === 'text' ? 'h-[240px]' : device.width ? 'h-[560px]' : 'h-[400px]';
    const frame = (
      <iframe
        srcDoc={previewHtml}
        // A vertical wall is WALL_HEIGHT tall, plus the preview page's padding.
        className={`block w-full border-0 ${frameHeight}`}
        title={`Widget Preview - ${selectedLayout} on ${device.label}`}
        sandbox="allow-scripts allow-same-origin"
      />
    );

    return (
      <div className="">
        <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
          <div className="bg-gray-100 px-4 py-2 border-b border-gray-200 flex flex-wrap items-center gap-2 text-sm text-gray-600">
            <div className="flex gap-1">
              <div className="w-3 h-3 rounded-full bg-red-400"></div>
              <div className="w-3 h-3 rounded-full bg-yellow-400"></div>
              <div className="w-3 h-3 rounded-full bg-green-400"></div>
            </div>
            <span className="ml-2">Widget Preview - {layoutOptions.find(opt => opt.value === selectedLayout)?.label}</span>
            <div className="ml-auto flex items-center gap-2">
              {device.width && <span className="text-xs text-gray-500">{device.width}px wide</span>}
              <div className="flex rounded-lg border border-gray-200 bg-white p-0.5" role="group" aria-label="Preview on">
                {PREVIEW_DEVICES.map((d) => {
                  const Icon = d.icon;
                  const active = d.value === previewDevice;
                  return (
                    <button
                      key={d.value}
                      type="button"
                      onClick={() => setPreviewDevice(d.value)}
                      aria-pressed={active}
                      title={d.width ? `${d.label}, ${d.width}px` : d.label}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${active ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200' : 'text-gray-600 hover:text-gray-900'}`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          {device.width ? (
            <div className="flex justify-center bg-gray-100 px-4 py-6">
              {/* box-content: the border sits outside, so the page inside is exactly the device width. */}
              <div
                className={`box-content max-w-full overflow-hidden border-gray-800 bg-white shadow-lg ${device.value === 'mobile' ? 'rounded-[28px] border-[10px]' : 'rounded-[20px] border-[12px]'}`}
                style={{ width: device.width }}
              >
                {frame}
              </div>
            </div>
          ) : frame}
        </div>
      </div>
    );
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-6xl overflow-hidden p-0">
        {/* Header */}
        <div className="bg-gradient-to-r from-blue-50 via-white to-indigo-50 px-8 py-6 border-b border-gray-100">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3 text-2xl">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center">
                {mode === 'edit' ? <Edit3 className="w-5 h-5 text-white" /> : <Plus className="w-5 h-5 text-white" />}
              </div>
              {mode === 'edit' ? `Edit: ${widget?.name || 'Widget'}` : 'Create New Widget'}
            </DialogTitle>

          </DialogHeader>
        </div>

        {/* Tabs Navigation */}
        <div className="pt-4 p-8 bg-white border-b border-gray-100 max-h-[86vh] overflow-y-auto">
          <Tabs value={activeTab} onValueChange={(value: string) => setActiveTab(value as any)}>
            <TabsList className="bg-gray-50 p-1 rounded-xl border border-gray-200">
              <TabsTrigger value="create" className="flex items-center gap-2 rounded-lg px-4 py-2 data-[state=active]:bg-white data-[state=active]:shadow-sm">
                {mode === 'edit' ? <Edit3 className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                {mode === 'edit' ? 'Edit Widget' : 'Create Widget'}
              </TabsTrigger>
              <TabsTrigger value="preview" className="flex items-center gap-2 rounded-lg px-4 py-2 data-[state=active]:bg-white data-[state=active]:shadow-sm">
                <Eye className="h-4 w-4" />
                Preview
              </TabsTrigger>
              <TabsTrigger value="embed" className="flex items-center gap-2 rounded-lg px-4 py-2 data-[state=active]:bg-white data-[state=active]:shadow-sm">
                <Code2 className="h-4 w-4" />
                Embed Code
              </TabsTrigger>
            </TabsList>

            {/* Content */}
            <div className="mt-6 overflow-y-auto">
              <TabsContent value="create" className="space-y-6 px-0">
                {/* A Video Reviews widget is a whole client account, not a view over
                    reviews we already scraped, so it asks for entirely different
                    things: who they are, how they log in, and what it should look
                    like. Same fields as the video app's own New Tenant dialog. */}
                {isVideo && <LayoutSelector />}

                {isVideo ? (
                  <VideoTenantForm />
                ) : (
                <>
                {/* Basic Information */}
                <div className="bg-white border border-gray-200 rounded-xl p-6">
                  <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
                    <Settings className="w-5 h-5 text-blue-600" />
                    Basic Information
                  </h3>
                  <div className="space-y-4 flex gap-4">
                    <div className="w-1/2">
                      <Label htmlFor="name" className="text-sm font-medium text-gray-700">
                        Widget Name *
                      </Label>
                      <Input
                        id="name"
                        type="text"
                        value={formData.name}
                        onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                        placeholder="e.g., Homepage Reviews, Product Reviews"
                        className="mt-1"
                      />
                    </div>

                    <div className="w-1/2">
                      <Label htmlFor="businessUrl" className="text-sm font-medium text-gray-700">
                        Business URL *
                      </Label>
                      <Select
                        value={formData.businessUrlId}
                        onValueChange={(value) => setFormData(prev => ({ ...prev, businessUrlId: value }))}
                      >
                        <SelectTrigger className="mt-1">
                          <SelectValue placeholder={isLoadingBusinessUrls ? "Loading..." : "Select a business URL"} />
                        </SelectTrigger>
                        <SelectContent>
                          {businessUrls.map((url) => (
                            <SelectItem key={url._id} value={url._id}>
                              <div className="flex items-center gap-2">
                                <span className="text-sm">{url.name}</span>
                                <span className="text-xs text-gray-500 capitalize">({url.source})</span>
                              </div>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>

                {/* Display Options */}
                <div className="bg-white border border-gray-200 rounded-xl p-6">
                  <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
                    <Eye className="w-5 h-5 text-blue-600" />
                    Display Options
                  </h3>
                  <div className="space-y-6 flex gap-4">
                    {/* Theme Color */}
                    <div className="hidden">
                      <Label className="text-sm font-medium text-gray-700 mb-3 block">
                        Theme Color
                      </Label>
                      <div className="flex flex-col gap-4">
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setFormData(prev => ({ ...prev, themeColor: "#000000" }))}
                            className={`w-12 h-12 rounded-xl border-2 transition-all duration-200 ${formData.themeColor === "#000000"
                              ? 'border-blue-500 shadow-lg'
                              : 'border-gray-200 hover:border-gray-300'
                              }`}
                            style={{ backgroundColor: "#000000" }}
                            title="Black Theme"
                          />
                          <button
                            type="button"
                            onClick={() => setFormData(prev => ({ ...prev, themeColor: "#FFFFFF" }))}
                            className={`w-12 h-12 rounded-xl border-2 transition-all duration-200 ${formData.themeColor === "#FFFFFF"
                              ? 'border-blue-500 shadow-lg'
                              : 'border-gray-200 hover:border-gray-300'
                              }`}
                            style={{ backgroundColor: "#FFFFFF" }}
                            title="White Theme"
                          />
                        </div>
                        <div className="ml-0">
                          <p className="text-sm font-medium text-gray-700">
                            {formData.themeColor === "#000000" ? "Black Theme" : "White Theme"}
                          </p>
                          <p className="text-xs text-gray-500">
                            Clean, professional look for any website
                          </p>
                        </div>

                      </div>
                    </div>

                    {/* Display Toggles */}
                    <div className="flex flex-col gap-6 w-full">
                      <div className="flex gap-4">
                        <div className="flex items-center justify-between w-1/2 bg-gray-50 p-3 rounded-xl border border-gray-200">
                          <div>
                            <Label className="text-sm font-medium text-gray-700">Show Ratings</Label>
                            <p className="text-xs text-gray-500">Display star ratings</p>
                          </div>
                          <Switch
                            checked={formData.showRatings}
                            onCheckedChange={(checked) => setFormData(prev => ({ ...prev, showRatings: checked }))}
                          />
                        </div>
                        <div className="flex items-center justify-between w-1/2 bg-gray-50 p-3 rounded-xl border border-gray-200">
                          <div>
                            <Label className="text-sm font-medium text-gray-700">Show Dates</Label>
                            <p className="text-xs text-gray-500">Display review dates</p>
                          </div>
                          <Switch
                            checked={formData.showDates}
                            onCheckedChange={(checked) => setFormData(prev => ({ ...prev, showDates: checked }))}
                          />
                        </div>
                      </div>
                      <div className="flex gap-4">
                        <div className="flex items-center justify-between w-1/2 bg-gray-50 p-3 rounded-xl border border-gray-200">
                          <div>
                            <Label className="text-sm font-medium text-gray-700">Show Profile Pictures</Label>
                            <p className="text-xs text-gray-500">Display reviewer avatars</p>
                          </div>
                          <Switch
                            checked={formData.showProfilePictures}
                            onCheckedChange={(checked) => setFormData(prev => ({ ...prev, showProfilePictures: checked }))}
                          />
                        </div>

                        {/* Minimum Rating - Only show for Google business URLs */}
                        {(() => {
                          const selectedBusinessUrl = businessUrls.find(url => url._id === formData.businessUrlId);
                          const isGoogleBusiness = selectedBusinessUrl?.source === 'google';
                          const isFacebookBusiness = selectedBusinessUrl?.source === 'facebook';

                          if (isGoogleBusiness) {
                            return (
                              <div>
                                <Label className="text-sm font-medium text-gray-700">Minimum Rating</Label>
                                <Select
                                  value={formData.minRating.toString()}
                                  onValueChange={(value) => setFormData(prev => ({ ...prev, minRating: parseInt(value) }))}
                                >
                                  <SelectTrigger className="mt-1">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {[1, 2, 3, 4, 5].map((rating) => (
                                      <SelectItem key={rating} value={rating.toString()}>
                                        {rating} Star{rating > 1 ? 's' : ''} and above
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                            );
                          } else if (isFacebookBusiness) {
                            return (
                              <div>
                                <Label className="text-sm font-medium text-gray-700">Review Filter</Label>
                                <Select
                                  value={formData.minRating.toString()}
                                  onValueChange={(value) => setFormData(prev => ({ ...prev, minRating: parseInt(value) }))}
                                >
                                  <SelectTrigger className="mt-1">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="2">Recommended only</SelectItem>
                                    <SelectItem value="1">All reviews (recommended + not recommended)</SelectItem>
                                  </SelectContent>
                                </Select>
                                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 mt-2">
                                  <div className="flex items-start gap-2">
                                    <Star className="w-4 h-4 text-blue-600 mt-0.5" />
                                    <div>
                                      <p className="text-sm font-medium text-blue-900">Facebook Reviews</p>
                                      <p className="text-xs text-blue-700 mt-1">
                                        Facebook reviews use "recommended" vs "not recommended" instead of star ratings.
                                        {formData.minRating === 2
                                          ? " Only positive (recommended) reviews will be shown."
                                          : " Both positive and negative reviews will be displayed."
                                        }
                                      </p>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          } else if (formData.businessUrlId) {
                            // Fallback for when business URL is selected but source is unknown
                            return (
                              <div>
                                <Label className="text-sm font-medium text-gray-700">Minimum Rating</Label>
                                <Select
                                  value={formData.minRating.toString()}
                                  onValueChange={(value) => setFormData(prev => ({ ...prev, minRating: parseInt(value) }))}
                                >
                                  <SelectTrigger className="mt-1">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {[1, 2, 3, 4, 5].map((rating) => (
                                      <SelectItem key={rating} value={rating.toString()}>
                                        {rating} Star{rating > 1 ? 's' : ''} and above
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                            );
                          }

                          return null; // Don't show anything if no business URL is selected
                        })()}
                      </div>

                      {selectedLayout === 'grid' && (
                        <div className="flex gap-4 items-end">
                          <div className="w-1/2">
                            <Label htmlFor="initialReviewCount" className="text-sm font-medium text-gray-700">Initial Reviews to Show</Label>
                            <p className="text-xs text-gray-500 mb-1">Number of reviews displayed on page load</p>
                            <Input
                              id="initialReviewCount"
                              type="number"
                              min={1}
                              max={50}
                              value={formData.initialReviewCount}
                              onChange={(e) => setFormData(prev => ({ ...prev, initialReviewCount: parseInt(e.target.value) || 12 }))}
                              className="mt-1"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                </>
                )}

                {/* Action Button */}
                <div className="flex justify-end pt-4 border-t border-gray-100">
                  <Button
                    onClick={() => {
                      handleSubmit();
                    }}
                    disabled={isSubmitting || (isVideo && mode === 'create' && !videoSlug)}
                    className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-lg hover:shadow-xl transition-all duration-300 px-8 py-3"
                    size="lg"
                  >
                    {isSubmitting ? (
                      <>
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                        {mode === 'edit' ? 'Updating...' : 'Creating...'}
                      </>
                    ) : (
                      <>
                        {mode === 'edit' ? <Edit3 className="h-4 w-4 mr-2" /> : <Plus className="h-4 w-4 mr-2" />}
                        {mode === 'edit' ? 'Update Widget' : 'Create Widget'}
                      </>
                    )}
                  </Button>
                </div>
              </TabsContent>

              <TabsContent value="preview" className="space-y-6 px-0">
                <LayoutSelector />
                {selectedLayout === 'wall' && (
                  <WallLayoutControls value={wallSettings} onChange={setWallSettings} />
                )}
                {isFilterableLayout(selectedLayout) && (
                  <ServiceFilterControls value={serviceFilter} services={selectedBusinessServices} onChange={setServiceFilter} />
                )}
                {selectedLayout === 'text' && (
                  <TextLayoutControls value={textTemplate} onChange={setTextTemplate} source={textSource} stats={textStats} />
                )}
                {selectedLayout === 'summary' && (
                  <SummaryLayoutControls value={summarySettings} onChange={setSummarySettings} />
                )}
                {selectedLayout === 'logo' && (
                  <div className="bg-white border border-gray-200 rounded-xl p-4">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-4">
                      <h4 className="font-semibold text-gray-900">Logo Badge Settings</h4>
                      <p className="text-sm text-gray-500">
                        Clicking it opens the reviews sidebar. Google shows its real stars; Facebook, the share who recommend.
                      </p>
                    </div>
                    <Segmented
                      label="Size"
                      value={logoSize}
                      options={[
                        { value: "small", label: "Small" },
                        { value: "medium", label: "Medium" },
                        { value: "large", label: "Large" },
                      ]}
                      onChange={setLogoSize}
                    />
                  </div>
                )}
                {hasShadowOption(selectedLayout) && (
                  <ShadowControl value={backgroundShadow} onChange={setBackgroundShadow} />
                )}
                <PreviewFrame />
              </TabsContent>

              <TabsContent value="embed" className="space-y-6 px-0">
                <LayoutSelector />
                {selectedLayout === 'wall' && (
                  <WallLayoutControls value={wallSettings} onChange={setWallSettings} />
                )}
                {isFilterableLayout(selectedLayout) && (
                  <ServiceFilterControls value={serviceFilter} services={selectedBusinessServices} onChange={setServiceFilter} />
                )}
                {selectedLayout === 'text' && (
                  <TextLayoutControls value={textTemplate} onChange={setTextTemplate} source={textSource} stats={textStats} />
                )}
                {selectedLayout === 'summary' && (
                  <SummaryLayoutControls value={summarySettings} onChange={setSummarySettings} />
                )}
                {selectedLayout === 'logo' && (
                  <div className="bg-white border border-gray-200 rounded-xl p-4">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-4">
                      <h4 className="font-semibold text-gray-900">Logo Badge Settings</h4>
                      <p className="text-sm text-gray-500">
                        Clicking it opens the reviews sidebar. Google shows its real stars; Facebook, the share who recommend.
                      </p>
                    </div>
                    <Segmented
                      label="Size"
                      value={logoSize}
                      options={[
                        { value: "small", label: "Small" },
                        { value: "medium", label: "Medium" },
                        { value: "large", label: "Large" },
                      ]}
                      onChange={setLogoSize}
                    />
                  </div>
                )}

                {hasShadowOption(selectedLayout) && (
                  <ShadowControl value={backgroundShadow} onChange={setBackgroundShadow} />
                )}

                <div className="bg-white border border-gray-200 rounded-xl p-6">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h4 className="font-semibold text-gray-900 flex items-center gap-2">
                        <Code2 className="w-5 h-5 text-blue-600" />
                        Embed Code - {layoutOptions.find(opt => opt.value === selectedLayout)?.label}
                      </h4>
                      <p className="text-sm text-gray-600 mt-1">
                        {layoutOptions.find(opt => opt.value === selectedLayout)?.description}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className={`transition-all duration-200 ${copiedCode === selectedLayout
                        ? 'bg-green-50 border-green-300 text-green-700'
                        : 'hover:bg-blue-50 hover:border-blue-300'
                        }`}
                      onClick={() => handleCopyCode(generateEmbedCode(selectedLayout))}
                    >
                      {copiedCode === selectedLayout ? (
                        <>
                          <Check className="h-4 w-4 mr-1" />
                          Copied!
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4 mr-1" />
                          Copy Code
                        </>
                      )}
                    </Button>
                  </div>

                  <div className="relative">
                    <pre className="bg-gray-900 text-gray-100 rounded-xl p-4 text-sm overflow-x-auto border border-gray-200">
                      <code>{generateEmbedCode(selectedLayout)}</code>
                    </pre>
                  </div>
                </div>

                {/* JSON reviews API. Per business, so it needs a saved scraper widget
                    to know which business; video widgets have their own v1 API. */}
                {mode === 'edit' && widget && widget.type !== 'video' && formData.businessUrlId && (
                  <ReviewsApiPanel
                    businessId={formData.businessUrlId}
                    businessName={businessUrls.find(url => url._id === formData.businessUrlId)?.name}
                    domain={domain}
                  />
                )}

                {selectedLayout === 'summary' && (
                  <div className="bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-200 rounded-xl p-6">
                    <h4 className="font-semibold text-blue-900 mb-2">Using it in WordPress</h4>
                    <ul className="text-blue-800 text-sm space-y-1.5 list-disc list-inside">
                      <li>Paste the code into a <strong>Custom HTML</strong> block, or any HTML box in your page builder.</li>
                      <li>Google and Facebook side by side: paste this client&apos;s Google Summary and Facebook Summary codes together, inside one row: <code className="bg-blue-100 px-1 rounded">{'<div style="display:flex;gap:40px;justify-content:center;align-items:center">'}</code> … <code className="bg-blue-100 px-1 rounded">{'</div>'}</code></li>
                      <li>It takes the page&apos;s font and keeps itself up to date as new reviews come in.</li>
                      <li>Clicking it opens the reviews sidebar, the same one the Badge opens.</li>
                    </ul>
                    <p className="text-blue-900 text-sm font-medium mt-4 mb-1.5">Styling it with CSS</p>
                    <p className="text-blue-800 text-sm mb-2">
                      Target <code className="bg-blue-100 px-1 rounded">#reviewhub-summary-{widgetId}</code> or <code className="bg-blue-100 px-1 rounded">.reviewhub-summary</code>; the parts are <code className="bg-blue-100 px-1 rounded">.rh-summary-logo</code>, <code className="bg-blue-100 px-1 rounded">.rh-summary-stars</code>, <code className="bg-blue-100 px-1 rounded">.rh-summary-count</code>, <code className="bg-blue-100 px-1 rounded">.rh-summary-label</code> and <code className="bg-blue-100 px-1 rounded">.rh-summary-caption</code>, and each also has its own id such as <code className="bg-blue-100 px-1 rounded">#reviewhub-summary-{widgetId}-count</code>. Your CSS always wins, no <code className="bg-blue-100 px-1 rounded">!important</code> needed.
                    </p>
                    <pre className="bg-white text-gray-800 rounded-lg p-3 text-xs overflow-x-auto border border-blue-200"><code>{`#reviewhub-summary-${widgetId}-count { font-size: 30px; }
.reviewhub-summary .rh-summary-label { color: #1f2937; }
@media (max-width: 640px) { .reviewhub-summary { font-size: 12px; } }`}</code></pre>
                  </div>
                )}

                {selectedLayout === 'text' && (
                  <div className="bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-200 rounded-xl p-6">
                    <h4 className="font-semibold text-blue-900 mb-2">Using it in WordPress</h4>
                    <ul className="text-blue-800 text-sm space-y-1.5 list-disc list-inside">
                      <li>Paste the code into a <strong>Custom HTML</strong> block, or any HTML box in your page builder (Elementor, Divi, WPBakery).</li>
                      <li>Put it inside a heading or a sentence: it takes that spot&apos;s font, size and colour. Only the star is gold.</li>
                      <li>It already reads correctly before the numbers load, and keeps itself up to date as new reviews come in.</li>
                      <li>Use it as many times as you like on one page, each with its own wording. Using it twice on one page? Change the second one&apos;s <code className="bg-blue-100 px-1 rounded">id</code> so each stays unique.</li>
                    </ul>
                    <p className="text-blue-900 text-sm font-medium mt-4 mb-1.5">Styling it with CSS</p>
                    <p className="text-blue-800 text-sm mb-2">
                      Target the whole line with <code className="bg-blue-100 px-1 rounded">#reviewhub-text-{widgetId}</code> or <code className="bg-blue-100 px-1 rounded">.reviewhub-text</code>, and the star with <code className="bg-blue-100 px-1 rounded">.reviewhub-text-star</code>. Your CSS always wins, no <code className="bg-blue-100 px-1 rounded">!important</code> needed.
                    </p>
                    <pre className="bg-white text-gray-800 rounded-lg p-3 text-xs overflow-x-auto border border-blue-200"><code>{`#reviewhub-text-${widgetId} { font-weight: 700; }
.reviewhub-text-star { color: #e11d48; }`}</code></pre>
                  </div>
                )}

                {mode === 'create' && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-6">
                    <div className="flex items-start gap-4">
                      <Sparkles className="w-6 h-6 text-amber-600 mt-1" />
                      <div>
                        <h4 className="font-semibold text-amber-900 mb-2">Ready to Embed?</h4>
                        <p className="text-amber-700 text-sm mb-4">
                          Create your widget first to get the actual embed code with a real widget ID.
                          The code above shows the structure but needs to be generated after widget creation.
                        </p>
                        <Button
                          onClick={() => setActiveTab("create")}
                          variant="outline"
                          size="sm"
                          className="border-amber-300 text-amber-800 hover:bg-amber-100"
                        >
                          ← Back to Create Widget
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </TabsContent>
            </div>
          </Tabs>
        </div>


      </DialogContent>
    </Dialog>
  );
};

export default CreateWidgetModal;
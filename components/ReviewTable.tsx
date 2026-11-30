import { useEffect, useState } from "react";
import { useToast } from "../hooks/use-toast";
import { AlertTriangle, CheckCircle2, Star, Store } from "lucide-react";
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from "./ui/table";
import { Rating } from "./ui/Rating";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { formatTimeAgo } from "../lib/utils";
import Image from "next/image";
import type { ServiceCategory } from "../lib/reviewCategories";

export interface IReviewItem {
  _id?: string;       
  reviewId?: string;   
  source?: 'google' | 'facebook'; 
  businessUrl?: {       
    source: 'google' | 'facebook';
  };
  author: string;
  rating?: number | null;
  recommendationStatus?: 'recommended' | 'not_recommended' | string; 
  content?: string | null;
  postedAt?: string;   
  scrapedAt?: string | Date; 
  profilePicture?: string; 
  userProfile?: string;
  /** Service categories (keys of the business's services). Absent or empty: general feedback. */
  categories?: string[];
  categorySource?: 'rule' | 'manual';
  /** Set when a full crawl no longer found this review on the platform. A flag only. */
  missingSince?: string | Date;
}
interface ReviewTableProps {
  reviews: IReviewItem[];
  isLoading?: boolean;
  emptyState?: React.ReactNode;
  error?: Error | null;
  onReviewDeleted?: (reviewId: string) => void;
  urlHash?: string;
  /** The business's service categories. With these, each row shows its tags and can be re-tagged by hand. */
  services?: ServiceCategory[];
  onReviewTagged?: (reviewId: string, categories: string[], categorySource: 'rule' | 'manual') => void;
}

type Tagging = { categories: string[]; categorySource: 'rule' | 'manual' };

/**
 * Marks a review the platform no longer shows (the reviewer deleted it, or Google
 * hid it). The review stays until an operator deletes it with the bin button.
 */
function MissingBadge({ since, source }: { since: string | Date; source?: string }) {
  const platform = source === 'facebook' ? 'Facebook' : 'Google';
  const when = new Date(since).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <span
      className="ml-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800"
      title={`Not found on ${platform} in the full crawl of ${when}. The reviewer may have deleted it, or ${platform} hid it. It still shows in widgets until you delete it here.`}
    >
      <AlertTriangle className="h-3 w-3" /> Not on {platform}
    </span>
  );
}

/** The row's tags as small chips; "General" when it has none. */
function ServiceChips({ tagging, services }: { tagging: Tagging; services: ServiceCategory[] }) {
  const labels = tagging.categories
    .map((key) => services.find((s) => s.key === key)?.label ?? key);
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {labels.length === 0 ? (
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">General</span>
      ) : labels.map((label) => (
        <span key={label} className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">{label}</span>
      ))}
      {tagging.categorySource === 'manual' && (
        <span className="text-[10px] uppercase tracking-wide text-slate-400" title="Set by hand; the rules leave it alone">manual</span>
      )}
    </span>
  );
}

const ReviewTable = ({  reviews, isLoading = false, emptyState, error, onReviewDeleted, urlHash, services, onReviewTagged }: ReviewTableProps) => {
  const [selectedReview, setSelectedReview] = useState<IReviewItem | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [reviewToDelete, setReviewToDelete] = useState<IReviewItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Hand-set tags, shown at once; dropped when fresh reviews arrive.
  const [tagOverrides, setTagOverrides] = useState<Record<string, Tagging>>({});
  const [tagEditorFor, setTagEditorFor] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState<string[]>([]);
  const [isSavingTags, setIsSavingTags] = useState(false);
  useEffect(() => { setTagOverrides({}); }, [reviews]);

  const taggingOf = (review: IReviewItem): Tagging =>
    (review.reviewId && tagOverrides[review.reviewId]) || {
      categories: review.categories ?? [],
      categorySource: review.categorySource ?? 'rule',
    };


  const openReviewModal = (review: IReviewItem) => {
    setSelectedReview(review);
    setIsModalOpen(true);
  };

  const closeReviewModal = () => {
    setSelectedReview(null);
    setIsModalOpen(false);
  };

  const handleDeleteClick = (review: IReviewItem) => {
    setReviewToDelete(review);
    setDeleteDialogOpen(true);
  };

  const { toast } = useToast();

  const handleDeleteConfirm = async () => {
    if (!reviewToDelete || !urlHash) {
      return;
    }

    setIsDeleting(true);
    try {
      const response = await fetch('/api/reviews/delete', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          reviewId: reviewToDelete.reviewId,
          source: reviewToDelete.source || reviewToDelete.businessUrl?.source,
          urlHash: urlHash,
        }),
      });

      const data = await response.json();

      if (data.success) {
        // Call the callback to refresh the reviews list
        if (onReviewDeleted && reviewToDelete.reviewId) {
          onReviewDeleted(reviewToDelete.reviewId);
        }
        setDeleteDialogOpen(false);
        setReviewToDelete(null);
        toast({ title: "Review deleted" });
      } else {
        toast({ title: "Could not delete the review", description: data.message || "Please try again.", variant: "destructive" });
      }
    } catch (error) {
      toast({ title: "Could not delete the review", description: "Check your connection and try again.", variant: "destructive" });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeleteCancel = () => {
    setDeleteDialogOpen(false);
    setReviewToDelete(null);
  };

  /** Saves a review's tags by hand, or hands it back to the rules with null. */
  const saveTags = async (review: IReviewItem, categories: string[] | null) => {
    if (!review.reviewId || !urlHash) return;
    setIsSavingTags(true);
    try {
      const response = await fetch('/api/reviews/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewId: review.reviewId,
          source: review.source || review.businessUrl?.source || 'google',
          urlHash,
          categories,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast({ title: "Could not save the tags", description: data.message || "Please try again.", variant: "destructive" });
        return;
      }
      const result = data as Tagging;
      setTagOverrides((prev) => ({ ...prev, [review.reviewId as string]: result }));
      onReviewTagged?.(review.reviewId, result.categories, result.categorySource);
      setTagEditorFor(null);
      toast({ title: categories === null ? "Back to automatic tags" : "Review tagged" });
    } catch {
      toast({ title: "Could not save the tags", description: "Check your connection and try again.", variant: "destructive" });
    } finally {
      setIsSavingTags(false);
    }
  };

  // Function to truncate text and determine if "Read more" is needed
  const getTruncatedContent = (content: string | null | undefined, maxLength: number = 100) => {
    if (!content) return { text: "", needsReadMore: false };
    if (content.length <= maxLength) return { text: content, needsReadMore: false };
    return { text: content.substring(0, maxLength) + "...", needsReadMore: true };
  };

  // Default empty state if none provided
  const defaultEmptyState = (
    <div className="text-center py-10"> {/* Increased padding */}
      <div className="w-16 h-16 mx-auto flex items-center justify-center rounded-full bg-slate-100  text-slate-400 mb-4">
        <Star className="h-6 w-6" aria-hidden="true" /> {/* Increased icon size */}
      </div>
      <h3 className="text-lg font-medium text-slate-800  mb-1">No Reviews Found</h3>
      <p className="text-slate-500 text-sm">
        There are no reviews to display for the current selection.
      </p>
    </div>
  );

  if (error) {
    return (
      <div className="bg-white  rounded-xl shadow-sm border border-red-300  overflow-hidden">
        <div className="p-6 text-center text-red-600 ">
          <AlertTriangle className="mx-auto mb-3 h-8 w-8" aria-hidden="true" />
          <h3 className="text-lg font-medium mb-1">Error Loading Reviews</h3>
          <p className="text-sm">{error.message || "An unexpected error occurred."}</p>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="bg-white  rounded-xl shadow-sm border border-slate-200  overflow-hidden">
        <div className="p-6">
          <div className="animate-pulse space-y-4">
            <div className="h-10 bg-slate-200  rounded"></div> {/* Header placeholder */}
            {[...Array(3)].map((_, i) => ( // Skeleton for 3 rows
              <div key={i} className="h-16 bg-slate-200  rounded"></div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!reviews || reviews.length === 0) {
    return (
      <div className="bg-white  rounded-xl shadow-sm border border-slate-200  overflow-hidden">
        <div className="p-6">
          {emptyState || defaultEmptyState}
        </div>
      </div>
    );
  }

  const getReviewSource = (review: IReviewItem): 'google' | 'facebook' | 'unknown' => {
    return review.source || review.businessUrl?.source || 'unknown';
  };

  const getDisplayDate = (review: IReviewItem): string => {
    if (review.postedAt) return formatTimeAgo(review.postedAt);
    if (review.scrapedAt) {
      try {
        return formatTimeAgo(
          typeof review.scrapedAt === 'string' ? review.scrapedAt : review.scrapedAt.toISOString()
        );
      } catch (error) {
        console.error("Error parsing date:", error);
        return "Invalid Date";
      }
    }
    return "N/A";
  };

  // Helper to get initials from author name
  const getInitials = (name: string | undefined) => {
    if (!name) return '?';
    const words = name.trim().split(' ').filter(Boolean);
    if (words.length === 0) return '?';
    if (words.length === 1) return words[0][0].toUpperCase();
    return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  };

  return (
    <div className="bg-white  rounded-xl border  overflow-hidden">
      {/* review-widget-slide-in class removed as its definition is unknown, add if needed */}
      <div className="overflow-x-auto"> {/* Removed hide-scrollbar, manage with global CSS if needed */}
        <Table>
          <TableHeader className="bg-slate-50">
            <TableRow>
              <TableHead className="w-[130px] px-4 py-3 text-xs font-medium text-slate-500 uppercase tracking-wider">Source</TableHead>
              <TableHead className="px-4 py-3 text-xs font-medium text-slate-500  uppercase tracking-wider">Reviewer</TableHead>
              <TableHead className="w-[120px] px-4 py-3 text-xs font-medium text-slate-500  uppercase tracking-wider">Rating</TableHead>
              <TableHead className="px-4 py-3 text-xs font-medium text-slate-500  uppercase tracking-wider">Review</TableHead>
              {services && (
                <TableHead className="w-[170px] px-4 py-3 text-xs font-medium text-slate-500  uppercase tracking-wider">Service</TableHead>
              )}
              <TableHead className="w-[150px] px-4 py-3 text-xs font-medium text-slate-500  uppercase tracking-wider text-right">Date</TableHead>
              <TableHead className="w-[100px] px-4 py-3 text-xs font-medium text-slate-500  uppercase tracking-wider text-center">Actions</TableHead>
            </TableRow>
          </TableHeader>
         
          <TableBody className="divide-y divide-slate-200 ">
            {reviews.map((review: IReviewItem, index: number) => {
              const source = getReviewSource(review);

              return (
                <TableRow key={`${review.reviewId || review._id || 'review'}-${index}`} className="hover:bg-slate-50/50  transition-colors">
                  <TableCell className="px-4 py-3 whitespace-nowrap">
                    <div className="flex items-center justify-center">
                      {source === 'google' ? (
                        <div className="relative w-6 h-6">
                          <Image 
                            src="/google_logo.png" 
                            alt="Google" 
                            width={24}
                            height={24}
                            className="object-contain"
                          />
                        </div>
                      ) : source === 'facebook' ? (
                        <div className="relative w-6 h-6">
                          <Image 
                            src="/facebook-logo.png" 
                            alt="Facebook" 
                            width={24}
                            height={24}
                            className="object-contain"
                          />
                        </div>
                      ) : (
                        <div className="w-6 h-6 rounded-md flex items-center justify-center text-sm bg-slate-100 text-slate-600">
                          <Store className="h-4 w-4" aria-hidden="true" />
                        </div>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="px-4 py-3 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <div className="relative w-8 h-8 rounded-full overflow-hidden bg-slate-100 flex items-center justify-center">
                        {(() => {
                          const profilePic = review.profilePicture || review.userProfile;
                          const isFacebook = getReviewSource(review) === 'facebook';
                          if (profilePic) {
                            if (isFacebook) {
                              // Use regular <img> for Facebook to avoid Next.js Image issues
                              return (
                                <img
                                  src={profilePic}
                                  alt={`${review.author || 'Anonymous'}'s profile`}
                                  className="w-full h-full object-cover rounded-full"
                                  onError={(e) => { e.currentTarget.style.display = 'none'; const fallback = e.currentTarget.nextElementSibling as HTMLElement; if (fallback) fallback.style.display = 'flex'; }}
                                />
                              );
                            } else {
                              // Use <Image> for Google
                              return (
                                <Image
                                  src={profilePic}
                                  alt={`${review.author || 'Anonymous'}'s profile`}
                                  width={32}
                                  height={32}
                                  className="object-cover rounded-full"
                                  onError={(e: any) => { e.target.onerror = null; e.target.style.display = 'none'; const fallback = e.target.nextElementSibling; if (fallback) fallback.style.display = 'flex'; }}
                                />
                              );
                            }
                          }
                          return null;
                        })()}
                        {/* Initials fallback, hidden if image loads */}
                        <span
                          className="absolute inset-0 flex items-center justify-center text-base font-semibold text-slate-500 bg-slate-100"
                          style={{ display: (review.profilePicture || review.userProfile) ? 'none' : 'flex' }}
                        >
                          {getInitials(review.author)}
                        </span>
                      </div>
                      <span className="font-medium">{review.author && review.author !== '' ? review.author : 'Anonymous Reviewer'}</span>
                      {review.missingSince && <MissingBadge since={review.missingSince} source={source} />}
                    </div>
                  </TableCell>
                  <TableCell className="px-4 py-3 whitespace-nowrap">
                    {/* Facebook: always show recommendation status if present, else rating, else fallback */}
                    {source === 'facebook' && review.recommendationStatus === 'recommended' ? (
                      <span className="px-2 py-0.5 inline-flex text-xs leading-5 font-semibold rounded-full bg-green-100 text-green-800">Recommended</span>
                    ) : source === 'facebook' && review.recommendationStatus === 'not_recommended' ? (
                      <span className="px-2 py-0.5 inline-flex text-xs leading-5 font-semibold rounded-full bg-red-100 text-red-800">Not Recommended</span>
                    ) : typeof review.rating === 'number' ? (
                      <Rating value={review.rating} size="xs"/>
                    ) : (
                      <span className="text-slate-400 text-xs italic">No Rating</span>
                    )}
                  </TableCell>
                  <TableCell className="px-4 py-3">
                    {(() => {
                      const { text, needsReadMore } = getTruncatedContent(review.content);
                      return (
                        <div className="text-sm text-slate-700 max-w-sm lg:max-w-md xl:max-w-lg">
                          {review.content ? (
                            <div>
                              <span>{text}</span>
                              {needsReadMore && (
                                <button
                                  onClick={() => openReviewModal(review)}
                                  className="ml-1 text-blue-600 hover:text-blue-800 font-medium cursor-pointer underline"
                                >
                                  Read more
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="italic text-slate-400">No content provided.</span>
                          )}
                        </div>
                      );
                    })()}
                  </TableCell>
                  {services && (
                    <TableCell className="px-4 py-3">
                      {review.reviewId && urlHash ? (
                        <Popover
                          open={tagEditorFor === review.reviewId}
                          onOpenChange={(open) => {
                            if (open) setTagDraft(taggingOf(review).categories);
                            setTagEditorFor(open ? (review.reviewId as string) : null);
                          }}
                        >
                          <PopoverTrigger asChild>
                            <button
                              type="button"
                              className="rounded-md px-1 py-0.5 text-left hover:bg-slate-100"
                              title="Change which service this review is about"
                            >
                              <ServiceChips tagging={taggingOf(review)} services={services} />
                            </button>
                          </PopoverTrigger>
                          <PopoverContent align="start" className="w-64 p-3">
                            <p className="mb-2 text-xs font-medium text-slate-500">This review is about</p>
                            <div className="space-y-2">
                              {services.map((s) => {
                                const id = `tag-${review.reviewId}-${s.key}`;
                                const checked = tagDraft.includes(s.key);
                                return (
                                  <label key={s.key} htmlFor={id} className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                                    <Checkbox
                                      id={id}
                                      checked={checked}
                                      onCheckedChange={(v) =>
                                        setTagDraft((prev) => (v === true ? [...prev, s.key] : prev.filter((k) => k !== s.key)))
                                      }
                                    />
                                    {s.label}
                                  </label>
                                );
                              })}
                            </div>
                            <p className="mt-2 text-[11px] text-slate-400">Nothing ticked means general feedback.</p>
                            <div className="mt-3 flex items-center justify-between gap-2">
                              <Button type="button" variant="ghost" size="sm" disabled={isSavingTags} onClick={() => void saveTags(review, null)}>
                                Automatic
                              </Button>
                              <Button type="button" size="sm" disabled={isSavingTags} onClick={() => void saveTags(review, services.filter((s) => tagDraft.includes(s.key)).map((s) => s.key))}>
                                {isSavingTags ? "Saving…" : "Save"}
                              </Button>
                            </div>
                          </PopoverContent>
                        </Popover>
                      ) : (
                        <ServiceChips tagging={taggingOf(review)} services={services} />
                      )}
                    </TableCell>
                  )}
                  <TableCell className="px-4 py-3 whitespace-nowrap text-sm text-slate-500 text-right">
                    {getDisplayDate(review)}
                  </TableCell>
                  <TableCell className="px-4 py-3 whitespace-nowrap text-center">
                    <button
                      onClick={() => handleDeleteClick(review)}
                      className="inline-flex items-center justify-center w-8 h-8 text-red-600 hover:text-red-700 hover:bg-red-50 border border-red-200 rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      disabled={isDeleting}
                      title="Delete review"
                    >
                      <svg 
                        className="w-4 h-4" 
                        fill="none" 
                        stroke="currentColor" 
                        viewBox="0 0 24 24" 
                        xmlns="http://www.w3.org/2000/svg"
                      >
                        <path 
                          strokeLinecap="round" 
                          strokeLinejoin="round" 
                          strokeWidth={2} 
                          d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" 
                        />
                      </svg>
                    </button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {/* Review Modal */}
      <Dialog open={isModalOpen} onOpenChange={closeReviewModal}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                {selectedReview && (() => {
                  const source = getReviewSource(selectedReview);
                  return (
                    <div className="flex items-center gap-2">
                      {source === 'google' ? (
                        <div className="relative w-5 h-5">
                          <Image 
                            src="/google_logo.png" 
                            alt="Google" 
                            width={20}
                            height={20}
                            className="object-contain"
                          />
                        </div>
                      ) : source === 'facebook' ? (
                        <div className="relative w-5 h-5">
                          <Image 
                            src="/facebook-logo.png" 
                            alt="Facebook" 
                            width={20}
                            height={20}
                            className="object-contain"
                          />
                        </div>
                      ) : (
                        <div className="w-5 h-5 rounded-md flex items-center justify-center text-xs bg-slate-100 text-slate-600">
                          <Store className="h-4 w-4" aria-hidden="true" />
                        </div>
                      )}
                      <span className="font-medium text-slate-900">
                        {selectedReview.author || "Anonymous"}
                      </span>
                      <span className="text-blue-500">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    </div>
                  );
                })()}
              </div>
            </DialogTitle>
          </DialogHeader>
          
          {selectedReview && (
            <div className="space-y-4">
              {/* Rating */}
              {typeof selectedReview.rating === 'number' ? (
                <div className="flex items-center gap-2">
                  <Rating value={selectedReview.rating} size="sm"/>
                  <span className="text-sm text-slate-600">
                    {getDisplayDate(selectedReview)}
                  </span>
                </div>
              ) : selectedReview.recommendationStatus === 'recommended' ? (
                <div className="flex items-center gap-2">
                  <span className="px-2 py-1 inline-flex text-sm leading-5 font-semibold rounded-full bg-green-100 text-green-800">
                    Recommended
                  </span>
                  <span className="text-sm text-slate-600">
                    {getDisplayDate(selectedReview)}
                  </span>
                </div>
              ) : selectedReview.recommendationStatus === 'not_recommended' ? (
                <div className="flex items-center gap-2">
                  <span className="px-2 py-1 inline-flex text-sm leading-5 font-semibold rounded-full bg-red-100 text-red-800">
                    Not Recommended
                  </span>
                  <span className="text-sm text-slate-600">
                    {getDisplayDate(selectedReview)}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-slate-400 text-sm italic">No Rating</span>
                  <span className="text-sm text-slate-600">
                    {getDisplayDate(selectedReview)}
                  </span>
                </div>
              )}

              {/* Review Content */}
              <div className="text-slate-700 leading-relaxed">
                {selectedReview.content || (
                  <span className="italic text-slate-400">No content provided.</span>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Review</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this review? This action cannot be undone.
              {reviewToDelete && (
                <div className="mt-2 p-3 bg-slate-50 rounded-md">
                  <p className="text-sm font-medium text-slate-700">
                    {reviewToDelete.author}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    {reviewToDelete.content?.substring(0, 100)}
                    {reviewToDelete.content && reviewToDelete.content.length > 100 && '...'}
                  </p>
                </div>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={handleDeleteCancel} disabled={isDeleting}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              // Keep the dialog open until the delete finishes, so its spinner and any
              // error are seen; it closes itself on success.
              onClick={(e) => { e.preventDefault(); void handleDeleteConfirm(); }}
              disabled={isDeleting}
              className="bg-red-600 hover:bg-red-700"
            >
              {isDeleting ? (
                <>
                  <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  Deleting...
                </>
              ) : (
                'Delete Review'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default ReviewTable;

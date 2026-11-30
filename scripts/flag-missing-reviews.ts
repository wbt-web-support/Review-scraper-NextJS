/**
 * Flags a business's stored Google reviews that a FINISHED full crawl did not
 * return, without paying for a new crawl. The scheduled crawler does this by
 * itself after every full crawl; this is for one that ran before that existed.
 *
 *   npx tsx --env-file=.env.local scripts/flag-missing-reviews.ts <businessId> <apifyRunId>          # dry run
 *   npx tsx --env-file=.env.local scripts/flag-missing-reviews.ts <businessId> <apifyRunId> --apply
 *
 * The run must be a full crawl of that business. Nothing is ever deleted: the
 * flag shows on the business's reviews page, and an operator decides.
 */
import mongoose from 'mongoose';
import dbConnect from '../lib/mongodb';
import * as apify from '../lib/apify';
import { flagMissingAfterFullCrawl } from '../lib/reviewCrawler';
import { getReviewBatchForBusinessUrl } from '../lib/storage';
import GoogleBusinessUrlModel from '../models/GoogleBusinessUrl.model';

async function main() {
  const [businessId, runId, flag] = process.argv.slice(2);
  if (!businessId || !runId) throw new Error('Usage: flag-missing-reviews.ts <businessId> <apifyRunId> [--apply]');
  await dbConnect();

  const business = await GoogleBusinessUrlModel.findById(businessId).lean<{ _id: mongoose.Types.ObjectId; name: string; urlHash: string; url: string }>().exec();
  if (!business) throw new Error(`No Google business ${businessId}`);

  const run = await apify.checkCrawlRun('google', runId);
  if (!run.succeeded) throw new Error(`Run ${runId} did not succeed (${run.status})`);
  const result = await apify.fetchCrawlResult('google', run.datasetId);

  const returned = new Set(result.reviews.map((r) => r.reviewId).filter(Boolean));
  const stored = (await getReviewBatchForBusinessUrl(business.urlHash, 'google'))?.reviews ?? [];
  const overlap = stored.filter((r) => r.reviewId && returned.has(r.reviewId)).length;
  console.log(`${business.name}: run returned ${returned.size} (listing says ${result.listingCount}), we hold ${stored.length}, ${overlap} in both`);
  if (overlap < returned.size * 0.9) throw new Error('This run does not look like a crawl of this business; stopping.');

  for (const r of stored.filter((r) => r.reviewId && !returned.has(r.reviewId))) {
    console.log(`  not on Google: ${r.author} (${r.rating}★, ${String(r.postedAt).slice(0, 10)}) "${(r.content || '').slice(0, 60)}"${r.missingSince ? ' [already flagged]' : ''}`);
  }

  if (flag !== '--apply') {
    console.log('Dry run. Add --apply to flag these.');
    return;
  }
  console.log(await flagMissingAfterFullCrawl(business, result, run.startedAt));
}

main()
  .catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());

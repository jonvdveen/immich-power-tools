import type { GetServerSideProps } from "next";

/**
 * Face Review's landing page merged into Manage People (`/`) — same filters,
 * same face counts, on the card grid. This stays as a redirect so the old
 * bookmarks, and the "back to the list" links inside a review session, keep
 * working. The filter is carried across because the two pages now speak the
 * same six-value vocabulary.
 */
export const getServerSideProps: GetServerSideProps = async ({ query }) => {
  const filter = typeof query.filter === "string" ? query.filter : undefined;
  return {
    redirect: {
      destination: filter ? `/?filter=${encodeURIComponent(filter)}` : "/",
      permanent: false,
    },
  };
};

export default function FaceReviewIndexRedirect() {
  return null;
}

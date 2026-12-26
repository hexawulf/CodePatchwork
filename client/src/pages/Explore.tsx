import { useLocation } from "wouter";
import Layout from "@/components/Layout";
import PublicGalleryView from "@/components/PublicGalleryView";
import { useSnippetContext } from "@/contexts/SnippetContext";
import { libraryHref } from "@/hooks/useLibraryView";

export default function Explore() {
  const { searchTerm, setSearchTerm, saveCopy } = useSnippetContext();
  const [, navigate] = useLocation();

  return (
    <Layout>
      <div className="mb-5">
        <h1
          tabIndex={-1}
          className="text-2xl font-bold tracking-tight text-foreground focus:outline-none"
        >
          Public gallery
        </h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Snippets that people have published.
        </p>
      </div>

      <PublicGalleryView
        mode="explore"
        externalSearch={searchTerm}
        onClearExternalSearch={() => setSearchTerm("")}
        onSaveCopy={(snippet) => {
          void saveCopy(snippet, () => navigate(libraryHref("private")));
        }}
      />
    </Layout>
  );
}

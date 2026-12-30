import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/PageHeader";
import { useLocation } from "react-router-dom";
import { useEffect } from "react";

const NotFound = () => {
  const { t } = useTranslation("common");
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted">
      <div className="text-center">
        <PageHeader className="mb-4" title={<>404</>} />
        <p className="mb-4 text-xl text-muted-foreground">{t("not_found.title")}</p>
        <a href="/" className="text-primary underline hover:text-primary/90">
          {t("not_found.back_home")}
        </a>
      </div>
    </div>
  );
};

export default NotFound;

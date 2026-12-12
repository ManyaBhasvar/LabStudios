import { cn } from "@/lib/utils";

export function PageContainer({
  children,
  fullWidth = false,
  className,
}: {
  children: React.ReactNode;
  fullWidth?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full flex-col gap-8 px-4 py-6 sm:px-6 lg:px-8",
        fullWidth ? "max-w-none" : "max-w-7xl",
        className
      )}
    >
      {children}
    </div>
  );
}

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
        "flex w-full flex-col gap-6 p-4 lg:p-6",
        fullWidth ? "max-w-none" : "max-w-[1600px]",
        className
      )}
    >
      {children}
    </div>
  );
}

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { formatOrderStatus, orderStatusTone } from "@/lib/store-format";
import type { OrderStatus } from "@/lib/store-types";

export function OrderStatusBadge({
  status,
  className,
}: {
  status: OrderStatus;
  className?: string;
}) {
  return (
    <Badge variant={orderStatusTone(status)} className={cn("shrink-0", className)}>
      {formatOrderStatus(status)}
    </Badge>
  );
}

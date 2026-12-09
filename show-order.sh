#!/bin/sh
set -eu

cd "$(dirname "$0")"
order_id=${1:-all}
order_id=${order_id#DK-}
case "$order_id" in
  all) order_id=-1 ;;
  ''|*[!0-9]*) printf 'Usage: sh show-order.sh [all|DK-0001]\n' >&2; exit 2 ;;
esac

env_file=.env.example
if [ -f .env ]; then env_file=.env; fi

rows=$(docker compose --env-file "$env_file" exec -T db sh -c '
  exec /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$MSSQL_SA_PASSWORD" -C \
    -d DeskKit -b -h -1 -W -w 512 -s "|" -v "OrderId=$1"
' sh "$order_id" <<'SQL'
SET NOCOUNT ON;
SELECT
    o.Id,
    o.Phone,
    REPLACE(REPLACE(REPLACE(i.VendorName, CHAR(13), ' '), CHAR(10), ' '), '|', '/'),
    REPLACE(REPLACE(REPLACE(i.ProductName, CHAR(13), ' '), CHAR(10), ' '), '|', '/'),
    i.Quantity,
    CAST(i.UnitPrice AS decimal(15,3)),
    CAST(i.UnitPrice * i.Quantity AS decimal(15,3)),
    CAST(o.Total AS decimal(15,3))
FROM dbo.Orders AS o
LEFT JOIN dbo.OrderItems AS i ON i.OrderId = o.Id
WHERE $(OrderId) = -1 OR o.Id = $(OrderId)
ORDER BY o.Id DESC, i.Id;
GO
SQL
)

printf '%s\n' "$rows" | awk -F '|' -v requested="$order_id" '
  function print_total() {
    print rule
    printf "TOTAL DUE ON DELIVERY   OMR %.3f\n\n", total
  }
  BEGIN { rule = "------------------------------------------------------------" }
  NF == 8 {
    if (order != $1) {
      if (order != "") print_total()
      order = $1
      total = $8
      printf "\nORDER DK-%04d   |   Contact: %s\n", order, ($2 == "" || $2 == "NULL" ? "Unavailable" : $2)
      print rule
    }
    if ($5 == "NULL" || $5 == "") {
      print "  No items recorded."
    } else {
      gsub(/[[:cntrl:]]/, "", $3)
      gsub(/[[:cntrl:]]/, "", $4)
      printf "  %s x %s\n    %s | OMR %.3f each | Line total OMR %.3f\n", $5, $4, $3, $6, $7
    }
  }
  END {
    if (order != "") {
      print_total()
    } else if (requested == -1) {
      print "No orders found."
    } else {
      printf "Order DK-%04d was not found.\n", requested > "/dev/stderr"
      exit 1
    }
  }'

// Sample shop for Anticorpo. Go, one RPC address, always HTTP 200, money as text.
// SICK=oversell,cents-drift turns bugs on. They are here on purpose: never copy them.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

type obj = map[string]any

type product struct {
	price string
	stock int
}
type order struct {
	product *product
	qty     int
	total   string
	stage   int
	eventAt string
	charges []string
}
type charge struct {
	key              string
	amount, refunded int
}
type account struct {
	email   string
	balance int
}

var (
	mu       sync.Mutex
	sick     = map[string]bool{}
	serial   int
	products = map[string]*product{}
	orders   = map[string]*order{}
	charges  = map[string]*charge{}
	accounts = map[string]*account{}
	coupons  = map[string]*int{}
	seen     = map[string]bool{}

	errMissing = errors.New("not found")
)

func id(prefix string) string { serial++; return fmt.Sprintf("%s_%d", prefix, serial) }

func cents(s string) int {
	f, _ := strconv.ParseFloat(s, 64)
	return int(math.Round(f * 100))
}
func money(c int) string {
	sign := ""
	if c < 0 {
		sign, c = "-", -c
	}
	return fmt.Sprintf("%s%d.%02d", sign, c/100, c%100)
}

// gap is the slow part between checking and writing. The bug lets go of the lock there.
func gap(bug string) {
	if sick[bug] {
		mu.Unlock()
		time.Sleep(5 * time.Millisecond)
		mu.Lock()
	}
}

func text(p obj, k string) string { s, _ := p[k].(string); return s }
func whole(p obj, k string) int   { f, _ := p[k].(float64); return int(f) }

var methods = map[string]func(obj) (obj, error){
	"addProduct": func(p obj) (obj, error) {
		i := id("prd")
		products[i] = &product{text(p, "price"), whole(p, "stock")}
		return obj{"ref": i}, nil
	},
	"getProduct": func(p obj) (obj, error) {
		x := products[text(p, "ref")]
		if x == nil {
			return nil, errMissing
		}
		return obj{"available": x.stock}, nil
	},
	"placeOrder": func(p obj) (obj, error) {
		x, qty := products[text(p, "product")], whole(p, "units")
		if x == nil {
			return nil, errMissing
		}
		if qty < 1 && !sick["negative-quantity"] {
			return nil, errors.New("invalid units")
		}
		if x.stock < qty {
			return nil, errors.New("out of stock")
		}
		gap("oversell")
		x.stock -= qty
		total := money(cents(x.price) * qty)
		if sick["cents-drift"] {
			f, _ := strconv.ParseFloat(x.price, 64)
			total = strconv.FormatFloat(f*float64(qty), 'f', -1, 64)
		}
		i := id("ord")
		orders[i] = &order{product: x, qty: qty, total: total}
		return obj{"ref": i, "total": total}, nil
	},
	"getOrder": func(p obj) (obj, error) {
		o := orders[text(p, "ref")]
		if o == nil {
			return nil, errMissing
		}
		return obj{"stage": o.stage, "chargeCount": len(o.charges)}, nil
	},
	"cancelOrder": func(p obj) (obj, error) {
		o := orders[text(p, "ref")]
		if o == nil {
			return nil, errMissing
		}
		if o.stage == 9 && !sick["double-cancel"] {
			return nil, errors.New("already cancelled")
		}
		o.stage = 9
		o.product.stock += o.qty
		return obj{}, nil
	},
	"charge": func(p obj) (obj, error) {
		o, key := orders[text(p, "order")], text(p, "key")
		if o == nil {
			return nil, errMissing
		}
		if len(o.charges) > 0 && !sick["retry-charge"] {
			if charges[o.charges[0]].key == key {
				return obj{"ref": o.charges[0]}, nil
			}
			return nil, errors.New("already paid")
		}
		gap("double-click-charge")
		i := id("chg")
		charges[i] = &charge{key: key, amount: cents(text(p, "amount"))}
		o.charges = append(o.charges, i)
		return obj{"ref": i}, nil
	},
	"getCharge": func(p obj) (obj, error) {
		c := charges[text(p, "ref")]
		if c == nil {
			return nil, errMissing
		}
		return obj{"givenBack": money(c.refunded)}, nil
	},
	"refund": func(p obj) (obj, error) {
		c, amount := charges[text(p, "ref")], cents(text(p, "amount"))
		if c == nil {
			return nil, errMissing
		}
		if c.refunded+amount > c.amount && !sick["double-refund"] {
			return nil, errors.New("already refunded")
		}
		c.refunded += amount
		return obj{}, nil
	},
	"orderNotice": func(p obj) (obj, error) {
		o, at := orders[text(p, "order")], text(p, "at")
		if o == nil {
			return nil, errMissing
		}
		if at > o.eventAt || sick["late-event"] {
			o.stage, o.eventAt = whole(p, "stage"), at
		}
		return obj{}, nil
	},
	"depositNotice": func(p obj) (obj, error) {
		a, event := accounts[text(p, "account")], text(p, "event")
		if a == nil {
			return nil, errMissing
		}
		if !seen[event] || sick["duplicate-deposit"] {
			a.balance += cents(text(p, "amount"))
		}
		seen[event] = true
		return obj{}, nil
	},
	"signUp": func(p obj) (obj, error) {
		email := text(p, "email")
		if !sick["email-case"] {
			email = strings.ToLower(email)
		}
		for _, a := range accounts {
			if a.email == email {
				return nil, errors.New("already registered")
			}
		}
		i := id("acc")
		accounts[i] = &account{email: email}
		return obj{"ref": i}, nil
	},
	"getAccount": func(p obj) (obj, error) {
		a := accounts[text(p, "ref")]
		if a == nil {
			return nil, errMissing
		}
		return obj{"balance": money(a.balance)}, nil
	},
	"transfer": func(p obj) (obj, error) {
		from, to, amount := accounts[text(p, "from")], accounts[text(p, "to")], cents(text(p, "amount"))
		if from == nil || to == nil {
			return nil, errMissing
		}
		if amount < 1 || from.balance < amount {
			return nil, errors.New("not enough money")
		}
		gap("overdraw")
		from.balance -= amount
		to.balance += amount
		return obj{}, nil
	},
	"addCoupon": func(p obj) (obj, error) {
		i, left := id("cpn"), whole(p, "uses")
		coupons[i] = &left
		return obj{"ref": i}, nil
	},
	"useCoupon": func(p obj) (obj, error) {
		left := coupons[text(p, "ref")]
		if left == nil {
			return nil, errMissing
		}
		if *left < 1 {
			return nil, errors.New("already used")
		}
		gap("coupon-reuse")
		*left--
		return obj{}, nil
	},
}

func main() {
	for _, s := range strings.Split(os.Getenv("SICK"), ",") {
		sick[s] = true
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "4103"
	}
	http.HandleFunc("/health", func(http.ResponseWriter, *http.Request) {})
	http.HandleFunc("/rpc", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Method string `json:"method"`
			Params obj    `json:"params"`
		}
		out := obj{"ok": false}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			out["error"] = err.Error()
		} else if run := methods[in.Method]; run == nil {
			out["error"] = "no such method"
		} else {
			mu.Lock()
			result, err := run(in.Params)
			mu.Unlock()
			if err != nil {
				out["error"] = err.Error()
			} else {
				out = obj{"ok": true, "result": result}
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(out)
	})
	log.Fatal(http.ListenAndServe("127.0.0.1:"+port, nil))
}

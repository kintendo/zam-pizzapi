import { z } from "zod";

// --- Service Config ---

const SERVICE_NAME = "Domino's Pizza Ordering API";
const SERVICE_DESCRIPTION = `Order pizza from Domino's via a multi-step workflow. All orders are Carryout/pickup.

Steps (call /run with the appropriate "action"):
1. find_store — Find nearby stores by address. Returns store IDs.
2. get_menu — Browse a store's menu by category. Returns product codes.
3. validate_order — Check if your order items are valid at the store.
4. price_order — Get a price breakdown for your order.
5. place_order — Submit the order with payment info.
6. track_order — Track order status by phone number.

Each response includes a "next_step" field guiding you to the next action.`;
const COST = 0;

// --- Shared Sub-Schemas ---

const AddressSchema = z.object({
	street: z.string(),
	city: z.string(),
	region: z.string().describe("State abbreviation, e.g. CA, NY"),
	postalCode: z.string(),
	type: z.enum(["House", "Apartment", "Business", "Other"]).default("House"),
});

const CustomerSchema = z.object({
	firstName: z.string(),
	lastName: z.string(),
	email: z.string().email(),
	phone: z.string().describe("10-digit phone number, no dashes"),
	address: AddressSchema,
});

const ProductSchema = z.object({
	code: z.string().describe("Variant code from the menu, e.g. 12SCMEATZA, 14SCREEN"),
	qty: z.number().int().min(1).default(1),
	options: z.record(z.string(), z.record(z.string(), z.string())).optional().describe("Topping/customization options"),
});

const PaymentSchema = z.object({
	type: z.enum(["CreditCard", "Cash"]).default("CreditCard"),
	number: z.string().optional().describe("Card number, no dashes"),
	expiration: z.string().optional().describe("MMYY format"),
	securityCode: z.string().optional().describe("CVV"),
	postalCode: z.string().optional().describe("Billing zip code"),
	tipAmount: z.number().default(0),
});

// --- Per-Action Input Schemas ---

const FindStoreSchema = z.object({
	action: z.literal("find_store"),
	address: z.string().describe("Full address or zip code to search near"),
});

const GetMenuSchema = z.object({
	action: z.literal("get_menu"),
	storeID: z.string(),
	category: z.string().optional().describe("Filter to a specific category name"),
});

const ValidateOrderSchema = z.object({
	action: z.literal("validate_order"),
	storeID: z.string(),
	customer: CustomerSchema.optional(),
	products: z.array(ProductSchema).min(1),
});

const PriceOrderSchema = z.object({
	action: z.literal("price_order"),
	storeID: z.string(),
	customer: CustomerSchema.optional(),
	products: z.array(ProductSchema).min(1),
	coupons: z.array(z.string()).optional(),
});

const PlaceOrderSchema = z.object({
	action: z.literal("place_order"),
	storeID: z.string(),
	customer: CustomerSchema,
	products: z.array(ProductSchema).min(1),
	coupons: z.array(z.string()).optional(),
	payment: PaymentSchema,
});

const TrackOrderSchema = z.object({
	action: z.literal("track_order"),
	phone: z.string().describe("Phone number used for the order"),
});

// --- Discriminated Union ---

const RUN_REQUEST_SCHEMA = z.discriminatedUnion("action", [
	FindStoreSchema,
	GetMenuSchema,
	ValidateOrderSchema,
	PriceOrderSchema,
	PlaceOrderSchema,
	TrackOrderSchema,
]);

const RUN_RESPONSE_SCHEMA = z.object({
	success: z.boolean(),
	action: z.string(),
	data: z.any(),
	next_step: z.string().optional(),
	error: z.string().optional(),
});

// --- Examples ---

const REQUEST_EXAMPLE: z.infer<typeof FindStoreSchema> = {
	action: "find_store",
	address: "1600 Pennsylvania Ave NW, Washington, DC 20500",
};

const RESPONSE_EXAMPLE: z.infer<typeof RUN_RESPONSE_SCHEMA> = {
	success: true,
	action: "find_store",
	data: {
		stores: [
			{
				storeID: "4337",
				storeName: "Domino's Pizza",
				phone: "202-555-0100",
				address: "123 Main St, Washington, DC 20001",
				isOpen: true,
				serviceMethodEstimatedWaitMinutes: "15-25",
			},
		],
	},
	next_step: "Call get_menu with the storeID of your chosen store to see available items.",
};

// --- Helpers ---

const DOMINOS_BASE = "https://order.dominos.com/power";
const TRACKER_BASE = "https://tracker.dominos.com/tracker-presentation-service/v2";

async function dominosFetch<T>(url: string, options?: RequestInit): Promise<T> {
	const headers: Record<string, string> = {
		Accept: "application/json",
		"Content-Type": "application/json",
		Referer: "https://order.dominos.com/en/pages/order/",
		"User-Agent":
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
	};

	const res = await fetch(url, {
		...options,
		headers: { ...headers, ...(options?.headers as Record<string, string>) },
	});

	if (!res.ok) {
		const body = await res.text().catch(() => "");
		throw new Error(`Dominos API error (${res.status}): ${body.slice(0, 500)}`);
	}

	return res.json() as Promise<T>;
}

interface OrderPayload {
	Order: Record<string, unknown>;
}

const DEFAULT_CUSTOMER: z.infer<typeof CustomerSchema> = {
	firstName: "Test",
	lastName: "User",
	email: "test@test.com",
	phone: "5555555555",
	address: { street: "123 Main St", city: "Anytown", region: "CA", postalCode: "90000", type: "House" },
};

function buildOrderPayload(params: {
	storeID: string;
	customer?: z.infer<typeof CustomerSchema>;
	products: z.infer<typeof ProductSchema>[];
	coupons?: string[];
	payment?: z.infer<typeof PaymentSchema>;
}): OrderPayload {
	const { storeID, products, coupons, payment } = params;
	const customer = params.customer ?? DEFAULT_CUSTOMER;

	const order: Record<string, unknown> = {
		Address: {
			Street: customer.address.street,
			City: customer.address.city,
			Region: customer.address.region,
			PostalCode: customer.address.postalCode,
			Type: customer.address.type || "House",
		},
		Coupons: (coupons || []).map((c, i) => ({ Code: c, Qty: 1, ID: i + 1 })),
		CustomerID: "",
		Email: customer.email,
		Extension: "",
		FirstName: customer.firstName,
		LastName: customer.lastName,
		LanguageCode: "en",
		OrderChannel: "OLO",
		OrderID: "",
		OrderMethod: "Web",
		OrderTaker: null,
		Payments: [] as Record<string, unknown>[],
		Phone: customer.phone.replace(/\D/g, ""),
		PhonePrefix: "",
		Products: products.map((p) => ({
			Code: p.code,
			Qty: p.qty,
			Options: p.options || {},
		})),
		ServiceMethod: "Carryout",
		SourcePage: "order",
		StoreID: storeID,
		Tags: {},
		Version: "1.0",
		NoCombine: true,
		Partners: {},
	};

	if (payment) {
		(order.Payments as Record<string, unknown>[]).push({
			Type: payment.type === "CreditCard" ? "CreditCard" : "Cash",
			...(payment.type === "CreditCard"
				? {
						Number: payment.number?.replace(/\D/g, ""),
						Expiration: payment.expiration?.replace(/\D/g, ""),
						SecurityCode: payment.securityCode,
						PostalCode: payment.postalCode,
					}
				: {}),
			Amount: 0,
			TipAmount: payment.tipAmount || 0,
		});
	}

	return { Order: order };
}

interface SimplifiedVariant {
	code: string;
	productCode: string;
	name: string;
	description: string;
	size: string;
	price: string;
}

interface SimplifiedMenu {
	categories: string[];
	items: SimplifiedVariant[];
}

function simplifyMenu(rawMenu: Record<string, unknown>, categoryFilter?: string): SimplifiedMenu {
	const products = (rawMenu.Products as Record<string, Record<string, unknown>>) || {};
	const variants = (rawMenu.Variants as Record<string, Record<string, unknown>>) || {};
	const categorization = rawMenu.Categorization as Record<string, unknown>;
	const food = categorization?.Food as Record<string, unknown> | undefined;

	const allCategories: string[] = [];
	const categoryProducts: Record<string, string[]> = {};

	// Walk the category tree to extract category names and their product codes
	function walkCategories(categories: unknown[], parentName?: string) {
		for (const cat of categories) {
			const c = cat as Record<string, unknown>;
			const name = (c.Name as string) || "";
			if (!name) continue;
			const fullName = parentName ? `${parentName} > ${name}` : name;
			const prods = c.Products as string[];
			if (Array.isArray(prods) && prods.length > 0) {
				allCategories.push(fullName);
				categoryProducts[fullName] = prods;
			}
			const subCats = c.Categories as unknown[];
			if (Array.isArray(subCats) && subCats.length > 0) {
				walkCategories(subCats, fullName);
			}
		}
	}

	const foodCategories = food?.Categories as unknown[];
	if (Array.isArray(foodCategories)) {
		walkCategories(foodCategories);
	}

	// Filter categories if requested
	const targetCategories = categoryFilter
		? allCategories.filter((c) => c.toLowerCase().includes(categoryFilter.toLowerCase()))
		: allCategories;

	const maxVariantsPerProduct = categoryFilter ? 6 : 3;
	const items: SimplifiedVariant[] = [];
	const seenProducts = new Set<string>();

	for (const catName of targetCategories) {
		const codes = categoryProducts[catName] || [];

		for (const productCode of codes) {
			if (seenProducts.has(productCode)) continue;
			seenProducts.add(productCode);

			const product = products[productCode];
			if (!product) continue;

			const variantCodes = product.Variants as string[];
			if (!Array.isArray(variantCodes)) continue;

			let variantCount = 0;
			for (const vc of variantCodes) {
				if (variantCount >= maxVariantsPerProduct) break;
				const v = variants[vc];
				if (!v) continue;

				items.push({
					code: vc,
					productCode,
					name: String(v.Name || product.Name || ""),
					description: String(product.Description || ""),
					size: String(v.SizeCode || ""),
					price: String(v.Price || ""),
				});
				variantCount++;
			}
		}
	}

	return { categories: allCategories, items };
}

// --- Action Handlers ---

type ActionResponse = z.infer<typeof RUN_RESPONSE_SCHEMA>;

async function handleFindStore(input: z.infer<typeof FindStoreSchema>): Promise<ActionResponse> {
	try {
		const url = `${DOMINOS_BASE}/store-locator?s=${encodeURIComponent(input.address)}&type=Carryout`;
		const data = await dominosFetch<Record<string, unknown>>(url);
		const stores = (data.Stores as Record<string, unknown>[]) || [];

		const simplified = stores.slice(0, 5).map((s) => {
			const rawAddress = String(s.AddressDescription || "");
			const addressLine = rawAddress.split("\n").slice(0, 2).join(", ");
			return {
				storeID: String(s.StoreID || ""),
				storeName: String(s.StoreName || addressLine),
				phone: String(s.Phone || ""),
				address: addressLine,
				isOpen: Boolean(s.IsOnlineNow),
				isCarryoutAvailable: Boolean((s.ServiceIsOpen as Record<string, unknown>)?.Carryout),
				estimatedWait: s.ServiceMethodEstimateMinutes
					? String((s.ServiceMethodEstimateMinutes as Record<string, unknown>)?.Carryout || "")
					: "",
				minDistance: String(s.MinDistance || ""),
			};
		});

		return {
			success: true,
			action: "find_store",
			data: { stores: simplified },
			next_step: "Call get_menu with the storeID of your chosen store to see available items.",
		};
	} catch (err) {
		return {
			success: false,
			action: "find_store",
			data: null,
			error: `Failed to find stores: ${err instanceof Error ? err.message : String(err)}`,
			next_step: "Try again with a more specific address (include street, city, state, and zip).",
		};
	}
}

async function handleGetMenu(input: z.infer<typeof GetMenuSchema>): Promise<ActionResponse> {
	try {
		const url = `${DOMINOS_BASE}/store/${input.storeID}/menu?lang=en&structured=true`;
		const rawMenu = await dominosFetch<Record<string, unknown>>(url);
		const menu = simplifyMenu(rawMenu, input.category);

		return {
			success: true,
			action: "get_menu",
			data: menu,
			next_step: input.category
				? 'Choose items using their variant "code" (not productCode). Call validate_order with your storeID, customer info, and selected products to verify the order. You can also call get_menu again with a different category.'
				: 'Browse categories by calling get_menu again with a "category" filter (e.g. "Pizza", "Wings"), or choose items by their variant "code" and call validate_order.',
		};
	} catch (err) {
		return {
			success: false,
			action: "get_menu",
			data: null,
			error: `Failed to get menu: ${err instanceof Error ? err.message : String(err)}`,
			next_step: "Verify the storeID is correct and try again.",
		};
	}
}

async function handleValidateOrder(input: z.infer<typeof ValidateOrderSchema>): Promise<ActionResponse> {
	try {
		const payload = buildOrderPayload({
			storeID: input.storeID,
			customer: input.customer,
			products: input.products,
		});

		const url = `${DOMINOS_BASE}/validate-order`;
		const data = await dominosFetch<Record<string, unknown>>(url, {
			method: "POST",
			body: JSON.stringify(payload),
		});

		const order = data.Order as Record<string, unknown> | undefined;
		const status = order?.Status as number | undefined;
		const statusItems = (order?.StatusItems as Record<string, unknown>[]) || [];

		const isValid = status === 0 || status === undefined;
		const issues = statusItems
			.filter((s) => (s.Code as string) !== "AutoAddedOrderId")
			.map((s) => String(s.Code || "") + ": " + String(s.Message || ""));

		return {
			success: isValid && issues.length === 0,
			action: "validate_order",
			data: { valid: isValid, issues },
			next_step: isValid
				? "Order is valid! Call price_order with the same details to see the total cost."
				: "Fix the issues listed above and call validate_order again.",
			error: issues.length > 0 ? issues.join("; ") : undefined,
		};
	} catch (err) {
		return {
			success: false,
			action: "validate_order",
			data: null,
			error: `Validation failed: ${err instanceof Error ? err.message : String(err)}`,
			next_step: "Check your product codes and customer info, then try again.",
		};
	}
}

async function handlePriceOrder(input: z.infer<typeof PriceOrderSchema>): Promise<ActionResponse> {
	try {
		const payload = buildOrderPayload({
			storeID: input.storeID,
			customer: input.customer,
			products: input.products,
			coupons: input.coupons,
		});

		const url = `${DOMINOS_BASE}/price-order`;
		const data = await dominosFetch<Record<string, unknown>>(url, {
			method: "POST",
			body: JSON.stringify(payload),
		});

		const order = data.Order as Record<string, unknown> | undefined;
		const amounts = order?.Amounts as Record<string, unknown> | undefined;
		const orderProducts = (order?.Products as Record<string, unknown>[]) || [];

		const pricing = {
			subtotal: amounts?.Menu || 0,
			surcharge: amounts?.Surcharge || 0,
			tax: amounts?.Tax || 0,
			total: amounts?.Customer || 0,
			items: orderProducts.map((p) => ({
				code: String(p.Code || ""),
				name: String(p.Name || ""),
				qty: p.Qty || 1,
				price: p.Price || 0,
			})),
		};

		return {
			success: true,
			action: "price_order",
			data: pricing,
			next_step: "Review the price. When ready, call place_order with the same details plus payment information to complete the order.",
		};
	} catch (err) {
		return {
			success: false,
			action: "price_order",
			data: null,
			error: `Pricing failed: ${err instanceof Error ? err.message : String(err)}`,
			next_step: "Validate your order first with validate_order, then try pricing again.",
		};
	}
}

async function handlePlaceOrder(input: z.infer<typeof PlaceOrderSchema>): Promise<ActionResponse> {
	try {
		const payload = buildOrderPayload({
			storeID: input.storeID,
			customer: input.customer,
			products: input.products,
			coupons: input.coupons,
			payment: input.payment,
		});

		const url = `${DOMINOS_BASE}/place-order`;
		const data = await dominosFetch<Record<string, unknown>>(url, {
			method: "POST",
			body: JSON.stringify(payload),
		});

		const order = data.Order as Record<string, unknown> | undefined;
		const status = order?.Status as number | undefined;
		const statusItems = (order?.StatusItems as Record<string, unknown>[]) || [];

		const issues = statusItems
			.filter((s) => (s.Code as string) !== "AutoAddedOrderId")
			.map((s) => String(s.Code || "") + ": " + String(s.Message || ""));

		if (status !== 0 && status !== undefined && issues.length > 0) {
			return {
				success: false,
				action: "place_order",
				data: null,
				error: `Order placement failed: ${issues.join("; ")}`,
				next_step: "Fix the issues and try place_order again.",
			};
		}

		return {
			success: true,
			action: "place_order",
			data: {
				orderID: String(order?.OrderID || ""),
				storeID: String(order?.StoreID || ""),
				estimatedWaitMinutes: String(order?.EstimatedWaitMinutes || ""),
				status: "placed",
			},
			next_step: "Order placed! Call track_order with the customer's phone number to check on the order status.",
		};
	} catch (err) {
		return {
			success: false,
			action: "place_order",
			data: null,
			error: `Order placement failed: ${err instanceof Error ? err.message : String(err)}`,
			next_step: "Verify payment info and try again, or call price_order first to confirm the total.",
		};
	}
}

async function handleTrackOrder(input: z.infer<typeof TrackOrderSchema>): Promise<ActionResponse> {
	try {
		const phone = input.phone.replace(/\D/g, "");
		const url = `${TRACKER_BASE}/orders?phonenumber=${phone}`;
		const data = await dominosFetch<Record<string, unknown>>(url);

		return {
			success: true,
			action: "track_order",
			data,
			next_step: "Call track_order again to get an updated status.",
		};
	} catch (err) {
		return {
			success: false,
			action: "track_order",
			data: null,
			error: `Tracking failed: ${err instanceof Error ? err.message : String(err)}`,
			next_step: "Make sure the phone number matches the one used for the order, and try again.",
		};
	}
}

// --- Business Logic Router ---

const businessLogic = async (input: z.infer<typeof RUN_REQUEST_SCHEMA>): Promise<z.infer<typeof RUN_RESPONSE_SCHEMA>> => {
	switch (input.action) {
		case "find_store":
			return handleFindStore(input);
		case "get_menu":
			return handleGetMenu(input);
		case "validate_order":
			return handleValidateOrder(input);
		case "price_order":
			return handlePriceOrder(input);
		case "place_order":
			return handlePlaceOrder(input);
		case "track_order":
			return handleTrackOrder(input);
	}
};

// --- HTTP Handlers (template pattern) ---

const handleRun = async (request: Request): Promise<Response> => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}

	const parsed = RUN_REQUEST_SCHEMA.safeParse(body);
	if (!parsed.success) {
		return Response.json({ error: parsed.error.flatten().fieldErrors }, { status: 400 });
	}

	try {
		return Response.json(await businessLogic(parsed.data));
	} catch (err) {
		return Response.json(
			{
				success: false,
				action: (body as Record<string, unknown>)?.action || "unknown",
				data: null,
				error: `Internal error: ${err instanceof Error ? err.message : String(err)}`,
			},
			{ status: 500 },
		);
	}
};

const buildRunContract = (baseUrl: string) => ({
	method: "POST",
	endpointPath: `${baseUrl}/run`,
	inputSchema: z.toJSONSchema(RUN_REQUEST_SCHEMA),
	outputSchema: z.toJSONSchema(RUN_RESPONSE_SCHEMA),
	requestExampleJson: JSON.stringify(REQUEST_EXAMPLE),
	responseExampleJson: JSON.stringify(RESPONSE_EXAMPLE),
});

const handleContract = (request: Request): Response => {
	const baseUrl = new URL(request.url).origin;
	const runContract = buildRunContract(baseUrl);

	return Response.json({
		listing: {
			title: SERVICE_NAME,
			description: SERVICE_DESCRIPTION,
			listingState: "published",
			price: { currency: "USD", amountCents: COST, unit: "call" },
			runContract,
		},
		runContract,
	});
};

export default {
	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);

		if (url.pathname === "/run" && request.method === "POST") {
			return handleRun(request);
		}

		if (url.pathname === "/contract" && request.method === "GET") {
			return handleContract(request);
		}

		if (url.pathname === "/" && request.method === "GET") {
			return Response.json({ service: SERVICE_NAME, description: SERVICE_DESCRIPTION });
		}

		return Response.json({ error: "Not found" }, { status: 404 });
	},
} satisfies ExportedHandler<Env>;

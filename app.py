import heapq
import json
import os
import re
import threading
import uuid
import xml.etree.ElementTree as ET
from abc import ABC, abstractmethod
from array import array
from collections import Counter, OrderedDict, defaultdict, deque
from datetime import datetime
from functools import wraps
from pathlib import Path
from urllib.parse import quote, urlsplit

from flask import (
    Flask,
    abort,
    flash,
    g,
    jsonify,
    redirect,
    render_template,
    request,
    session,
    url_for,
)
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename


ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("CAMPUSMARKET_DATA", ROOT / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR = ROOT / "static" / "uploads"
MAX_IMAGE_BYTES = 2 * 1024 * 1024
PRODUCT_FILE = DATA_DIR / "products.json"
USER_FILE = DATA_DIR / "users.json"
ORDER_FILE = DATA_DIR / "orders.json"
FAVORITE_FILE = DATA_DIR / "favorites.json"
CAMPUS_FILE = ROOT / "campus_routes.xml"
DATA_LOCK = threading.RLock()
CATEGORIES = (
    "Buku",
    "Elektronik",
    "Fashion",
    "Perlengkapan kuliah",
    "Hobi",
    "Lainnya",
)
CONDITIONS = ("Baru", "Sangat baik", "Baik", "Layak pakai")
CAMPUSES = ("Kampus Utama", "Kampus Barat", "Kampus Timur")
RECEIVING_METHODS = {
    "campus_pickup": "Ambil langsung di kampus",
    "agreed_meetup": "Bertemu di lokasi yang disepakati",
    "home_address": "Kirim ke alamat rumah atau kos",
    "courier": "Pengiriman melalui jasa kurir",
}
UNIVERSITIES = (
    "UIN Alauddin Makassar",
    "Universitas Hasanuddin",
    "Universitas Negeri Makassar",
    "Universitas Muslim Indonesia",
    "Universitas lainnya",
)
HANDOVER_LOCATIONS = (
    "Gerbang utama",
    "Perpustakaan",
    "Kantin",
    "Area parkir",
    "Lokasi lainnya",
)


def new_id(prefix):
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def now_text():
    return datetime.now().astimezone().isoformat(timespec="minutes")


def money_value(value):
    text = str(value or "").strip()
    if not re.fullmatch(r"(?:\d+|\d{1,3}(?:\.\d{3})+)", text):
        raise ValueError("Harga harus angka bulat, contohnya 10.000.")
    amount = int(text.replace(".", ""))
    if amount < 0:
        raise ValueError("Harga tidak boleh negatif.")
    if amount > 9_223_372_036_854_775_807:
        raise ValueError("Harga terlalu besar.")
    return amount


def clean_text(value, limit=120):
    return " ".join(str(value or "").strip().split())[:limit]


def normalize_whatsapp(value):
    raw_number = str(value or "").strip()
    if not raw_number:
        return ""
    if not re.fullmatch(r"[+\d\s().-]+", raw_number):
        raise ValueError("Masukkan nomor WhatsApp yang valid.")
    digits = re.sub(r"\D", "", raw_number)
    if digits.startswith("00"):
        digits = digits[2:]
    if digits.startswith("0"):
        digits = "62" + digits[1:]
    elif digits.startswith("8"):
        digits = "62" + digits
    if not re.fullmatch(r"628\d{7,11}", digits):
        raise ValueError(
            "Gunakan nomor WhatsApp Indonesia, misalnya 081234567890 atau +6281234567890."
        )
    return digits


def validate_receiving_details(values):
    method = clean_text(values.get("receiving_method"), 40)
    if method not in RECEIVING_METHODS:
        raise ValueError("Pilih metode dan lokasi penerimaan barang.")
    details = {"method": method, "method_label": RECEIVING_METHODS[method]}

    if method == "campus_pickup":
        university_choice = clean_text(values.get("university"), 100)
        if university_choice not in UNIVERSITIES:
            raise ValueError("Pilih universitas tempat pengambilan barang.")
        other_university = ""
        university = university_choice
        if university_choice == "Universitas lainnya":
            other_university = clean_text(values.get("other_university"), 100)
            if not other_university:
                raise ValueError("Masukkan nama universitas.")
            university = other_university
        handover_location = clean_text(values.get("handover_location"), 60)
        if handover_location not in HANDOVER_LOCATIONS:
            raise ValueError("Pilih lokasi penyerahan di kampus.")
        other_handover_location = ""
        location = handover_location
        if handover_location == "Lokasi lainnya":
            other_handover_location = clean_text(
                values.get("other_handover_location"), 120
            )
            if not other_handover_location:
                raise ValueError("Masukkan lokasi penyerahan lainnya.")
            location = other_handover_location
        details.update(
            {
                "university": university,
                "university_choice": university_choice,
                "other_university": other_university,
                "location": location,
                "handover_location": handover_location,
                "other_handover_location": other_handover_location,
            }
        )
    elif method == "agreed_meetup":
        location = clean_text(values.get("meeting_location"), 200)
        if not location:
            raise ValueError("Masukkan lokasi pertemuan yang disepakati.")
        details["location"] = location
    else:
        address_fields = (
            ("province", "Provinsi", 100),
            ("city", "Kota", 100),
            ("district", "Kecamatan", 100),
            ("village", "Kelurahan", 100),
            ("detail", "Alamat detail", 300),
        )
        address = {}
        for field, label, limit in address_fields:
            value = clean_text(values.get(field), limit)
            if not value:
                raise ValueError(f"{label} wajib diisi untuk pengiriman.")
            address[field] = value
        details["address"] = address
    return details


def store_uploaded_image(upload):
    if upload is None or not upload.filename:
        return None
    extension = Path(secure_filename(upload.filename)).suffix.lower()
    signatures = {
        ".jpg": lambda data: data.startswith(b"\xff\xd8\xff"),
        ".jpeg": lambda data: data.startswith(b"\xff\xd8\xff"),
        ".png": lambda data: data.startswith(b"\x89PNG\r\n\x1a\n"),
        ".gif": lambda data: data.startswith((b"GIF87a", b"GIF89a")),
        ".webp": lambda data: len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP",
    }
    if extension not in signatures:
        raise ValueError("Format foto harus JPG, PNG, GIF, atau WEBP.")
    content = upload.stream.read(MAX_IMAGE_BYTES + 1)
    if len(content) > MAX_IMAGE_BYTES:
        raise ValueError("Ukuran foto maksimal 2 MB.")
    if not signatures[extension](content):
        raise ValueError("Isi file tidak cocok dengan format foto yang dipilih.")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    filename = f"{uuid.uuid4().hex}{extension}"
    destination = UPLOAD_DIR / filename
    with destination.open("xb") as image_file:
        image_file.write(content)
    return f"uploads/{filename}"


def delete_uploaded_image(image_path):
    stored_path = Path(image_path or "")
    if len(stored_path.parts) != 2 or stored_path.parts[0] != "uploads":
        return
    target = UPLOAD_DIR / stored_path.name
    if target.is_file() and target.parent == UPLOAD_DIR:
        target.unlink()


class Stack:
    def __init__(self):
        self._items = []

    def push(self, item):
        self._items.append(item)

    def pop(self):
        return self._items.pop() if self._items else None

    def peek(self):
        return self._items[-1] if self._items else None

    def __len__(self):
        return len(self._items)

    def __iter__(self):
        return iter(reversed(self._items))


class Queue:
    def __init__(self, items=()):
        self._items = deque(items)

    def enqueue(self, item):
        self._items.append(item)

    def dequeue(self):
        return self._items.popleft() if self._items else None

    def peek(self):
        return self._items[0] if self._items else None

    def __len__(self):
        return len(self._items)

    def __iter__(self):
        return iter(self._items)


class Link:
    def __init__(self, value):
        self.value = value
        self.next = None


class LinkedList:
    def __init__(self):
        self.head = None
        self.tail = None
        self._length = 0

    def append(self, value):
        node = Link(value)
        if self.tail is None:
            self.head = node
        else:
            self.tail.next = node
        self.tail = node
        self._length += 1

    def find(self, predicate):
        current = self.head
        while current is not None:
            if predicate(current.value):
                return current.value
            current = current.next
        return None

    def remove(self, predicate):
        previous = None
        current = self.head
        while current is not None:
            if predicate(current.value):
                if previous is None:
                    self.head = current.next
                else:
                    previous.next = current.next
                if self.tail is current:
                    self.tail = previous
                self._length -= 1
                return current.value
            previous, current = current, current.next
        return None

    def __iter__(self):
        current = self.head
        while current is not None:
            yield current.value
            current = current.next

    def __len__(self):
        return self._length


class Basket(LinkedList):
    def set_quantity(self, product_id, quantity):
        item = self.find(lambda value: value["product_id"] == product_id)
        if item is None:
            return False
        item["quantity"] = quantity
        return True


class TreeNode:
    def __init__(self, key, value):
        self.key = key
        self.values = [value]
        self.left = None
        self.right = None


class ProductPriceTree:
    def __init__(self):
        self.root = None

    def insert(self, price, product):
        key = (int(price), str(product["id"]))
        if self.root is None:
            self.root = TreeNode(key, product)
            return
        node = self.root
        while True:
            if key == node.key:
                node.values.append(product)
                return
            side = "left" if key < node.key else "right"
            child = getattr(node, side)
            if child is None:
                setattr(node, side, TreeNode(key, product))
                return
            node = child

    def range_search(self, minimum=0, maximum=None):
        results = []
        upper = float("inf") if maximum is None else int(maximum)

        def visit(node):
            if node is None:
                return
            if node.key[0] >= minimum:
                visit(node.left)
            if minimum <= node.key[0] <= upper:
                results.extend(node.values)
            if node.key[0] <= upper:
                visit(node.right)

        visit(self.root)
        return results

    def in_order(self):
        results = []

        def visit(node):
            if node is None:
                return
            visit(node.left)
            results.extend(node.values)
            visit(node.right)

        visit(self.root)
        return results


class CampusGraph:
    def __init__(self, xml_path):
        self.adjacency = defaultdict(list)
        self.load(xml_path)

    def load(self, xml_path):
        if not Path(xml_path).exists():
            return
        root = ET.parse(xml_path).getroot()
        for node in root.findall("./routes/route"):
            start = node.get("from", "")
            end = node.get("to", "")
            distance = int(node.get("distance", "0"))
            if start and end and distance >= 0:
                self.adjacency[start].append((end, distance))
                self.adjacency[end].append((start, distance))

    def dijkstra(self, start):
        distances = {start: 0}
        previous = {}
        heap = [(0, start)]
        while heap:
            distance, node = heapq.heappop(heap)
            if distance != distances.get(node):
                continue
            for neighbor, weight in self.adjacency.get(node, ()):
                candidate = distance + weight
                if candidate < distances.get(neighbor, float("inf")):
                    distances[neighbor] = candidate
                    previous[neighbor] = node
                    heapq.heappush(heap, (candidate, neighbor))
        return distances, previous

    def shortest_route(self, start, destination):
        distances, previous = self.dijkstra(start)
        if destination not in distances:
            return {"distance": None, "path": []}
        path = [destination]
        while path[-1] != start:
            path.append(previous[path[-1]])
        path.reverse()
        return {"distance": distances[destination], "path": path}

    def breadth_first(self, start):
        visited = []
        pending = deque([start])
        seen = {start}
        while pending:
            node = pending.popleft()
            visited.append(node)
            for neighbor, _ in self.adjacency.get(node, ()):
                if neighbor not in seen:
                    seen.add(neighbor)
                    pending.append(neighbor)
        return visited

    def depth_first(self, start):
        visited = []
        pending = [start]
        seen = set()
        while pending:
            node = pending.pop()
            if node in seen:
                continue
            seen.add(node)
            visited.append(node)
            neighbors = self.adjacency.get(node, ())
            pending.extend(reversed([name for name, _ in neighbors]))
        return visited


class PermissionMixin:
    def can_manage(self, product):
        return self.role == "admin" or self.id == product.get("seller_id")


class Repository(ABC):
    @abstractmethod
    def all(self):
        raise NotImplementedError

    @abstractmethod
    def find(self, record_id):
        raise NotImplementedError

    @abstractmethod
    def add(self, record):
        raise NotImplementedError

    @abstractmethod
    def update(self, record_id, changes):
        raise NotImplementedError

    @abstractmethod
    def delete(self, record_id):
        raise NotImplementedError


class JsonRepository(Repository):
    def __init__(self, path, key):
        self.path = Path(path)
        self.key = key
        self.path.parent.mkdir(parents=True, exist_ok=True)
        if not self.path.exists():
            self._write([])

    def _read(self):
        with DATA_LOCK:
            try:
                with self.path.open("r", encoding="utf-8") as file:
                    data = json.load(file)
            except json.JSONDecodeError as error:
                raise RuntimeError(f"Data rusak pada {self.path.name}.") from error
            if not isinstance(data, list):
                raise RuntimeError(f"Format {self.path.name} harus berupa daftar JSON.")
            return data

    def _write(self, records):
        with DATA_LOCK:
            temporary = self.path.with_suffix(self.path.suffix + ".tmp")
            with temporary.open("w", encoding="utf-8") as file:
                json.dump(records, file, ensure_ascii=False, indent=2)
                file.flush()
                os.fsync(file.fileno())
            temporary.replace(self.path)

    def all(self):
        return self._read()

    def find(self, record_id):
        return next((row for row in self.all() if row.get(self.key) == record_id), None)

    def find_many(self, record_ids):
        requested = set(record_ids)
        return [row for row in self.all() if row.get(self.key) in requested]

    def filter(self, predicate):
        return [row for row in self.all() if predicate(row)]

    def replace_all(self, records):
        self._write(list(records))
        return self.all()

    def add(self, record):
        with DATA_LOCK:
            records = self.all()
            if any(row.get(self.key) == record.get(self.key) for row in records):
                raise ValueError("ID data sudah digunakan.")
            records.append(record)
            self._write(records)
            return record

    def update(self, record_id, changes):
        with DATA_LOCK:
            records = self.all()
            for index, row in enumerate(records):
                if row.get(self.key) == record_id:
                    records[index] = {**row, **changes}
                    self._write(records)
                    return records[index]
            return None

    def delete(self, record_id):
        with DATA_LOCK:
            records = self.all()
            retained = [row for row in records if row.get(self.key) != record_id]
            if len(retained) == len(records):
                return False
            self._write(retained)
            return True


class ProductValidationMixin:
    def validate_product(self, values):
        title = clean_text(values.get("title"), 90)
        description = clean_text(values.get("description"), 700)
        category = clean_text(values.get("category"), 60)
        condition = clean_text(values.get("condition"), 40)
        campus = clean_text(values.get("campus"), 60)
        price = money_value(values.get("price"))
        if len(title) < 3:
            raise ValueError("Nama barang minimal 3 karakter.")
        if not description:
            raise ValueError("Deskripsi barang wajib diisi.")
        if category not in CATEGORIES:
            raise ValueError("Pilih kategori yang tersedia.")
        if condition not in CONDITIONS:
            raise ValueError("Pilih kondisi yang tersedia.")
        if campus not in CAMPUSES:
            raise ValueError("Pilih lokasi kampus yang tersedia.")
        if price <= 0:
            raise ValueError("Harga harus lebih dari nol.")
        return {
            "title": title,
            "description": description,
            "category": category,
            "condition": condition,
            "campus": campus,
            "price": price,
        }


class ProductRepository(ProductValidationMixin, JsonRepository):
    def __init__(self, path):
        super().__init__(path, "id")

    def create_for_seller(self, values, seller, image_path=""):
        product = self.validate_product(values)
        if values.get("receiving"):
            product["receiving"] = values["receiving"]
        product.update(
            {
                "id": new_id("prd"),
                "seller_id": seller["id"],
                "seller_name": seller["name"],
                "created_at": now_text(),
                "active": True,
                "image": image_path,
            }
        )
        return self.add(product)


class Account:
    def __init__(self, record):
        self.id = record["id"]
        self.name = record["name"]
        self.email = record["email"]
        self.role = record.get("role", "student")
        self.active = record.get("active", True)

    def can_access_admin(self):
        return self.role == "admin"

    def display_label(self):
        return self.name


class StudentAccount(PermissionMixin, Account):
    def display_label(self):
        return f"{self.name} · Mahasiswa"


class AdminAccount(PermissionMixin, Account):
    def can_access_admin(self):
        return True

    def display_label(self):
        return f"{self.name} · Admin"


class AccountFactory:
    @staticmethod
    def from_record(record):
        if record.get("role") == "admin":
            return AdminAccount(record)
        return StudentAccount(record)


class UserRepository(JsonRepository):
    def __init__(self, path):
        super().__init__(path, "id")

    def by_email(self, email):
        normalized = email.strip().lower()
        return next(
            (user for user in self.all() if user.get("email", "").lower() == normalized),
            None,
        )

    def create_account(self, name, email, password, role="student"):
        normalized = email.strip().lower()
        if self.by_email(normalized):
            raise ValueError("Email tersebut sudah terdaftar.")
        record = {
            "id": new_id("usr"),
            "name": clean_text(name, 70),
            "email": normalized,
            "password_hash": generate_password_hash(password),
            "role": role,
            "active": True,
            "joined_at": now_text(),
        }
        return self.add(record)


class FavoriteRepository(JsonRepository):
    def __init__(self, path):
        super().__init__(path, "id")

    def for_user(self, user_id):
        return [row for row in self.all() if row.get("user_id") == user_id]

    def toggle(self, user_id, product_id):
        with DATA_LOCK:
            match = next(
                (
                    row
                    for row in self.all()
                    if row.get("user_id") == user_id
                    and row.get("product_id") == product_id
                ),
                None,
            )
            if match:
                self.delete(match["id"])
                return False
            self.add(
                {
                    "id": new_id("fav"),
                    "user_id": user_id,
                    "product_id": product_id,
                    "created_at": now_text(),
                }
            )
            return True


class OrderRepository(JsonRepository):
    def __init__(self, path):
        super().__init__(path, "id")

    def for_buyer(self, user_id):
        orders = [row for row in self.all() if row.get("buyer_id") == user_id]
        return sorted(orders, key=lambda row: row.get("created_at", ""), reverse=True)

    def for_seller(self, user_id):
        orders = [
            row
            for row in self.all()
            if any(item.get("seller_id") == user_id for item in row.get("items", []))
        ]
        return sorted(orders, key=lambda row: row.get("created_at", ""), reverse=True)


class CatalogIndex:
    def __init__(self, products):
        self.by_id = {}
        self.by_category = defaultdict(list)
        self.category_counts = Counter()
        self.by_price = ProductPriceTree()
        self.price_values = array("q")
        self.recent = OrderedDict()
        for product in products:
            self.add(product)

    def add(self, product):
        self.by_id[product["id"]] = product
        self.by_category[product["category"]].append(product)
        self.category_counts[product["category"]] += 1
        self.price_values.append(int(product["price"]))
        self.by_price.insert(product["price"], product)
        self.recent[product["id"]] = product
        self.recent.move_to_end(product["id"], last=False)

    def query(self, text="", category="", minimum=0, maximum=None):
        text = clean_text(text, 100).casefold()
        if not self.price_values:
            return []
        if minimum > max(self.price_values):
            return []
        if maximum is not None and maximum < min(self.price_values):
            return []
        if not text and not category and minimum == 0 and maximum is None:
            return list(self.recent.values())
        candidates = (
            list(self.by_category.get(category, []))
            if category in self.by_category
            else self.by_price.range_search(minimum, maximum)
        )
        if category in self.by_category:
            candidates = [
                product
                for product in candidates
                if minimum <= product["price"]
                and (maximum is None or product["price"] <= maximum)
            ]
        if text:
            candidates = [
                product
                for product in candidates
                if text in product["title"].casefold()
                or text in product["description"].casefold()
                or text in product["category"].casefold()
            ]
        return sorted(candidates, key=lambda product: product["created_at"], reverse=True)


class OrderPipeline:
    def __init__(self, orders):
        self.pending = Queue(
            order["id"] for order in orders if order.get("status") == "Menunggu konfirmasi"
        )
        self.history = Stack()

    def submit(self, order_id):
        self.pending.enqueue(order_id)

    def next_order(self):
        return self.pending.dequeue()

    def peek(self):
        return self.pending.peek()

    def record_processed(self, order_id):
        self.history.push({"order_id": order_id, "processed_at": now_text()})
        if len(self.history) > 100:
            self.history.pop()


class CampusMarket:
    def __init__(self):
        self.products = ProductRepository(PRODUCT_FILE)
        self.users = UserRepository(USER_FILE)
        self.orders = OrderRepository(ORDER_FILE)
        self.favorites = FavoriteRepository(FAVORITE_FILE)
        self.graph = CampusGraph(CAMPUS_FILE)
        self.pipeline = OrderPipeline(self.orders.all())

    def visible_products(self):
        return [item for item in self.products.all() if item.get("active", True)]

    def catalog(self, text="", category="", minimum=0, maximum=None):
        return CatalogIndex(self.visible_products()).query(
            text=text, category=category, minimum=minimum, maximum=maximum
        )

    def product_detail(self, product_id):
        product = self.products.find(product_id)
        if product is None or not product.get("active", True):
            return None
        route = self.graph.shortest_route(product["campus"], "Kampus Utama")
        product = dict(product)
        product["pickup_route"] = route
        return product

    def add_order(self, buyer, basket, note, receiving_details):
        if not len(basket):
            raise ValueError("Keranjang masih kosong.")
        lines = []
        total = 0
        for item in basket:
            product = self.products.find(item["product_id"])
            if product is None or not product.get("active", True):
                raise ValueError("Salah satu barang di keranjang tidak tersedia lagi.")
            if product["seller_id"] == buyer.id:
                raise ValueError("Barang milik sendiri tidak dapat dipesan.")
            quantity = max(1, min(int(item["quantity"]), 99))
            line = {
                "product_id": product["id"],
                "title": product["title"],
                "price": product["price"],
                "quantity": quantity,
                "seller_id": product["seller_id"],
                "seller_name": product["seller_name"],
                "campus": product["campus"],
                "seller_receiving": product.get("receiving"),
            }
            lines.append(line)
            total += line["price"] * quantity
        order = {
            "id": new_id("ord"),
            "buyer_id": buyer.id,
            "buyer_name": buyer.name,
            "items": lines,
            "total": total,
            "note": clean_text(note, 300),
            "receiving": receiving_details,
            "status": "Menunggu konfirmasi",
            "payment": "Bayar langsung saat bertemu",
            "created_at": now_text(),
        }
        self.orders.add(order)
        self.pipeline.submit(order["id"])
        return order

    def process_next_order(self):
        while True:
            order_id = self.pipeline.next_order()
            if order_id is None:
                return None
            order = self.orders.find(order_id)
            if order is not None and order.get("status") == "Menunggu konfirmasi":
                updated = self.orders.update(order_id, {"status": "Dikonfirmasi"})
                self.pipeline.record_processed(order_id)
                return updated


market = CampusMarket()
app = Flask(__name__)
app.secret_key = os.environ.get("CAMPUSMARKET_SECRET", "dev-only-change-this-secret")
app.config["MAX_CONTENT_LENGTH"] = MAX_IMAGE_BYTES + 128 * 1024


def seed_data():
    if not market.users.all():
        market.users.create_account(
            "Admin CampusMarket", "admin@campusmarket.local", "admin123", role="admin"
        )
        market.users.create_account(
            "Alya Mahasiswa", "alya@campusmarket.local", "mahasiswa123"
        )
    if not market.products.all():
        seller = market.users.by_email("alya@campusmarket.local")
        examples = [
            ("Kalkulus Jilid 1", "Buku kalkulus dengan catatan rapi di beberapa halaman.", 55000, "Buku", "Baik", "Kampus Utama", "https://images.unsplash.com/photo-1544947950-fa07a98d237f?auto=format&fit=crop&w=900&q=80"),
            ("Headphone Studio", "Suara jernih, kabel dan bantalan masih dalam kondisi baik.", 180000, "Elektronik", "Sangat baik", "Kampus Barat", "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=900&q=80"),
            ("Ransel Harian", "Ransel 20 liter, semua resleting berfungsi.", 95000, "Fashion", "Baik", "Kampus Timur", "https://images.unsplash.com/photo-1553062407-98eeb64c6a62?auto=format&fit=crop&w=900&q=80"),
            ("Kalkulator Scientific", "Kalkulator scientific cocok untuk praktikum dan ujian.", 125000, "Elektronik", "Sangat baik", "Kampus Utama", "https://images.unsplash.com/photo-1587145820266-a5951ee6f620?auto=format&fit=crop&w=900&q=80"),
            ("Lampu Meja LED", "Lampu belajar dengan tingkat kecerahan yang dapat diatur.", 70000, "Perlengkapan kuliah", "Baik", "Kampus Barat", "https://images.unsplash.com/photo-1507473885765-e6ed057f782c?auto=format&fit=crop&w=900&q=80"),
            ("Novel Laut Bercerita", "Novel terawat, sampul dan halaman lengkap.", 45000, "Buku", "Sangat baik", "Kampus Timur", "https://images.unsplash.com/photo-1512820790803-83ca734da794?auto=format&fit=crop&w=900&q=80"),
            ("Keyboard Mekanikal", "Keyboard ringkas untuk mengetik dan belajar.", 220000, "Elektronik", "Baik", "Kampus Utama", "https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=900&q=80"),
            ("Jaket Varsity", "Jaket ukuran M, bersih dan nyaman digunakan.", 110000, "Fashion", "Layak pakai", "Kampus Barat", "https://images.unsplash.com/photo-1551028719-00167b16eac5?auto=format&fit=crop&w=900&q=80"),
        ]
        for title, description, price, category, condition, campus, image in examples:
            market.products.create_for_seller(
                {
                    "title": title,
                    "description": description,
                    "price": price,
                    "category": category,
                    "condition": condition,
                    "campus": campus,
                },
                seller,
                image_path=image,
            )


seed_data()


def current_user():
    if "user" not in g:
        record = market.users.find(session.get("user_id"))
        g.user = AccountFactory.from_record(record) if record and record.get("active") else None
    return g.user


@app.before_request
def load_user():
    current_user()


@app.context_processor
def inject_template_data():
    user = current_user()
    favorites = market.favorites.for_user(user.id) if user else []
    return {
        "current_user": user,
        "favorite_ids": {row["product_id"] for row in favorites},
        "cart_count": sum(
            max(0, int(item.get("quantity", 0)))
            for item in session.get("cart", [])
            if isinstance(item, dict)
        ),
        "categories": CATEGORIES,
        "conditions": CONDITIONS,
        "campuses": CAMPUSES,
        "universities": UNIVERSITIES,
        "handover_locations": HANDOVER_LOCATIONS,
    }


@app.template_filter("product_image_src")
def product_image_src(image):
    if image and image.startswith("uploads/"):
        return url_for("static", filename=image)
    return image


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if current_user() is None:
            flash("Silakan masuk terlebih dahulu.", "warning")
            return redirect(url_for("login", next=request.path))
        return view(*args, **kwargs)

    return wrapped


def admin_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        user = current_user()
        if user is None:
            flash("Silakan masuk terlebih dahulu.", "warning")
            return redirect(url_for("login"))
        if not user.can_access_admin():
            abort(403)
        return view(*args, **kwargs)

    return wrapped


def basket_from_session():
    basket = Basket()
    for item in session.get("cart", []):
        if isinstance(item, dict) and item.get("product_id"):
            try:
                quantity = max(1, min(int(item.get("quantity", 1)), 99))
            except (TypeError, ValueError):
                quantity = 1
            basket.append({"product_id": item["product_id"], "quantity": quantity})
    return basket


def save_basket(basket):
    session["cart"] = list(basket)
    session.modified = True


def product_or_404(product_id, include_inactive=False):
    product = market.products.find(product_id)
    if product is None or (not include_inactive and not product.get("active", True)):
        abort(404)
    return product


def owns_product_or_403(user, product):
    if not user.can_manage(product):
        abort(403)


def safe_local_redirect(destination, fallback):
    parsed = urlsplit(destination or "")
    if (
        destination.startswith("/")
        and not destination.startswith("//")
        and "\\" not in destination
        and not parsed.netloc
    ):
        return destination
    return fallback


@app.route("/")
def home():
    try:
        minimum = money_value(request.args.get("min_price", 0) or 0)
        maximum_text = request.args.get("max_price", "").strip()
        maximum = money_value(maximum_text) if maximum_text else None
        if maximum is not None and maximum < minimum:
            raise ValueError("Harga maksimum harus sama atau lebih besar dari harga minimum.")
    except ValueError as error:
        flash(str(error), "warning")
        minimum, maximum = 0, None
    products = market.catalog(
        text=request.args.get("q", ""),
        category=request.args.get("category", ""),
        minimum=minimum,
        maximum=maximum,
    )
    return render_template(
        "home.html",
        products=products,
        query=request.args.get("q", ""),
        selected_category=request.args.get("category", ""),
        min_price=minimum or "",
        max_price=maximum or "",
        counts=Counter(item["category"] for item in market.visible_products()),
    )


@app.route("/register", methods=["GET", "POST"])
def register():
    if current_user():
        return redirect(url_for("home"))
    if request.method == "POST":
        name = clean_text(request.form.get("name"), 70)
        email = clean_text(request.form.get("email"), 150).lower()
        password = request.form.get("password", "")
        confirmation = request.form.get("confirm_password", "")
        if len(name) < 2:
            flash("Nama minimal 2 karakter.", "danger")
        elif "@" not in email or "." not in email.rsplit("@", 1)[-1]:
            flash("Masukkan alamat email yang valid.", "danger")
        elif len(password) < 8:
            flash("Kata sandi harus memiliki minimal 8 karakter.", "danger")
        elif password != confirmation:
            flash("Konfirmasi kata sandi tidak cocok.", "danger")
        else:
            try:
                user = market.users.create_account(name, email, password)
                session.clear()
                session["user_id"] = user["id"]
                flash("Akun berhasil dibuat. Selamat datang di CampusMarket!", "success")
                return redirect(url_for("home"))
            except ValueError as error:
                flash(str(error), "danger")
    return render_template("auth.html", mode="register")


@app.route("/login", methods=["GET", "POST"])
def login():
    if current_user():
        return redirect(url_for("home"))
    if request.method == "POST":
        user = market.users.by_email(clean_text(request.form.get("email"), 150).lower())
        password = request.form.get("password", "")
        if user and user.get("active") and check_password_hash(user["password_hash"], password):
            session.clear()
            session["user_id"] = user["id"]
            flash("Berhasil masuk. Selamat berbelanja!", "success")
            destination = request.args.get("next", "")
            return redirect(safe_local_redirect(destination, url_for("home")))
        flash("Email atau kata sandi tidak sesuai.", "danger")
    return render_template("auth.html", mode="login")


@app.route("/logout", methods=["POST"])
@login_required
def logout():
    session.clear()
    flash("Anda telah keluar dari akun.", "info")
    return redirect(url_for("home"))


@app.route("/product/<product_id>")
def product_detail(product_id):
    product = market.product_detail(product_id)
    if product is None:
        abort(404)
    seller = market.users.find(product["seller_id"])
    whatsapp_url = None
    if seller.get("whatsapp"):
        message = (
            f"Halo, saya tertarik dengan produk {product['title']} yang dijual "
            "di CampusMarket. Apakah produk ini masih tersedia?"
        )
        whatsapp_url = (
            f"https://wa.me/{seller['whatsapp']}?text={quote(message, safe='')}"
        )
    return render_template(
        "product_detail.html",
        product=product,
        seller=seller,
        whatsapp_url=whatsapp_url,
    )


@app.route("/product/new", methods=["GET", "POST"])
@login_required
def product_new():
    if request.method == "POST":
        try:
            values = market.products.validate_product(request.form)
            values["receiving"] = validate_receiving_details(request.form)
            image_path = store_uploaded_image(request.files.get("image"))
            product = market.products.create_for_seller(
                values, market.users.find(g.user.id), image_path=image_path or ""
            )
            flash("Barang berhasil dipublikasikan.", "success")
            return redirect(url_for("product_detail", product_id=product["id"]))
        except ValueError as error:
            flash(str(error), "danger")
    return render_template("product_form.html", product=None, title="Jual barang")


@app.route("/product/<product_id>/edit", methods=["GET", "POST"])
@login_required
def product_edit(product_id):
    product = product_or_404(product_id)
    owns_product_or_403(g.user, product)
    if request.method == "POST":
        try:
            values = market.products.validate_product(request.form)
            if request.form.get("receiving_method"):
                values["receiving"] = validate_receiving_details(request.form)
            image_path = store_uploaded_image(request.files.get("image"))
            if image_path:
                values["image"] = image_path
            updated = market.products.update(product_id, values)
            if image_path:
                delete_uploaded_image(product.get("image"))
            flash("Informasi barang berhasil diperbarui.", "success")
            return redirect(url_for("product_detail", product_id=updated["id"]))
        except ValueError as error:
            flash(str(error), "danger")
    return render_template("product_form.html", product=product, title="Edit barang")


@app.route("/product/<product_id>/delete", methods=["POST"])
@login_required
def product_delete(product_id):
    product = product_or_404(product_id)
    owns_product_or_403(g.user, product)
    market.products.update(product_id, {"active": False})
    flash("Barang dihapus dari katalog.", "success")
    return redirect(url_for("profile"))


@app.route("/cart")
@login_required
def cart():
    basket = basket_from_session()
    entries = []
    total = 0
    for line in basket:
        product = market.products.find(line["product_id"])
        if product is None or not product.get("active", True):
            continue
        subtotal = product["price"] * line["quantity"]
        entries.append({"product": product, "quantity": line["quantity"], "subtotal": subtotal})
        total += subtotal
    return render_template("cart.html", entries=entries, total=total)


@app.route("/cart/add/<product_id>", methods=["POST"])
@login_required
def cart_add(product_id):
    product = product_or_404(product_id)
    if product["seller_id"] == g.user.id:
        flash("Barang milik sendiri tidak dapat ditambahkan.", "warning")
        return redirect(url_for("product_detail", product_id=product_id))
    basket = basket_from_session()
    item = basket.find(lambda value: value["product_id"] == product_id)
    if item:
        item["quantity"] = min(item["quantity"] + 1, 99)
    else:
        basket.append({"product_id": product_id, "quantity": 1})
    save_basket(basket)
    flash("Barang ditambahkan ke keranjang.", "success")
    return redirect(url_for("cart"))


@app.route("/cart/update/<product_id>", methods=["POST"])
@login_required
def cart_update(product_id):
    basket = basket_from_session()
    try:
        quantity = int(request.form.get("quantity", "1"))
        if quantity < 1:
            basket.remove(lambda value: value["product_id"] == product_id)
        elif quantity > 99:
            raise ValueError
        else:
            basket.set_quantity(product_id, quantity)
    except ValueError:
        flash("Jumlah barang harus antara 1 dan 99.", "danger")
    save_basket(basket)
    return redirect(url_for("cart"))


@app.route("/cart/remove/<product_id>", methods=["POST"])
@login_required
def cart_remove(product_id):
    basket = basket_from_session()
    basket.remove(lambda value: value["product_id"] == product_id)
    save_basket(basket)
    flash("Barang dihapus dari keranjang.", "info")
    return redirect(url_for("cart"))


@app.route("/checkout", methods=["POST"])
@login_required
def checkout():
    try:
        receiving = validate_receiving_details(request.form)
        order = market.add_order(
            g.user, basket_from_session(), request.form.get("note", ""), receiving
        )
    except ValueError as error:
        flash(str(error), "danger")
        return redirect(url_for("cart"))
    session.pop("cart", None)
    flash(
        "Pesanan dibuat. Lanjutkan komunikasi dengan penjual untuk mengatur penerimaan barang.",
        "success",
    )
    return redirect(url_for("orders", created=order["id"]))


@app.route("/orders")
@login_required
def orders():
    buyer_orders = market.orders.for_buyer(g.user.id)
    seller_orders = market.orders.for_seller(g.user.id)
    return render_template(
        "orders.html",
        orders=buyer_orders,
        seller_orders=seller_orders,
        created=request.args.get("created"),
    )


@app.route("/favorite/<product_id>", methods=["POST"])
@login_required
def favorite_toggle(product_id):
    product_or_404(product_id)
    is_favorite = market.favorites.toggle(g.user.id, product_id)
    flash(
        "Barang ditambahkan ke favorit." if is_favorite else "Barang dihapus dari favorit.",
        "success",
    )
    destination = request.form.get("next", "")
    return redirect(safe_local_redirect(destination, url_for("favorites")))


@app.route("/favorites")
@login_required
def favorites():
    favorite_rows = market.favorites.for_user(g.user.id)
    products = market.products.find_many(row["product_id"] for row in favorite_rows)
    products = [product for product in products if product.get("active", True)]
    return render_template("favorites.html", products=products)


@app.route("/profile", methods=["GET", "POST"])
@login_required
def profile():
    user_record = market.users.find(g.user.id)
    if request.method == "POST":
        name = clean_text(request.form.get("name"), 70)
        try:
            whatsapp = normalize_whatsapp(request.form.get("whatsapp"))
        except ValueError as error:
            flash(str(error), "danger")
        else:
            if len(name) < 2:
                flash("Nama minimal 2 karakter.", "danger")
            else:
                market.users.update(
                    g.user.id, {"name": name, "whatsapp": whatsapp}
                )
                for product in market.products.all():
                    if product.get("seller_id") == g.user.id:
                        market.products.update(product["id"], {"seller_name": name})
                session["user_id"] = g.user.id
                flash("Profil berhasil diperbarui.", "success")
                return redirect(url_for("profile"))
    my_products = [
        item for item in market.products.all() if item.get("seller_id") == g.user.id
    ]
    return render_template("profile.html", account=user_record, my_products=my_products)


@app.route("/admin")
@admin_required
def admin_dashboard():
    users = market.users.all()
    products = market.products.all()
    all_orders = market.orders.all()
    return render_template(
        "admin.html",
        users=users,
        products=products,
        orders=sorted(all_orders, key=lambda row: row.get("created_at", ""), reverse=True),
        pending_count=len(market.pipeline.pending),
        next_order=market.pipeline.peek(),
        last_processed=market.pipeline.history.peek(),
    )


@app.route("/admin/users/<user_id>/toggle", methods=["POST"])
@admin_required
def admin_user_toggle(user_id):
    user = market.users.find(user_id)
    if user is None:
        abort(404)
    if user["id"] == g.user.id:
        flash("Status akun admin yang sedang digunakan tidak dapat diubah.", "warning")
    elif user.get("role") == "admin":
        flash("Akun admin tidak dapat dinonaktifkan dari halaman ini.", "warning")
    else:
        market.users.update(user_id, {"active": not user.get("active", True)})
        flash("Status pengguna berhasil diperbarui.", "success")
    return redirect(url_for("admin_dashboard"))


@app.route("/admin/products/<product_id>/delete", methods=["POST"])
@admin_required
def admin_product_delete(product_id):
    product_or_404(product_id, include_inactive=True)
    market.products.update(product_id, {"active": False})
    flash("Barang dihapus dari katalog.", "success")
    return redirect(url_for("admin_dashboard"))


@app.route("/admin/orders/process-next", methods=["POST"])
@admin_required
def admin_process_order():
    order = market.process_next_order()
    if order is None:
        flash("Tidak ada pesanan yang menunggu konfirmasi.", "info")
    else:
        flash(f"Pesanan {order['id']} dikonfirmasi melalui antrean.", "success")
    return redirect(url_for("admin_dashboard"))


@app.route("/api/campus/<path:campus_name>")
def campus_routes(campus_name):
    if campus_name not in market.graph.adjacency:
        abort(404)
    distances, _ = market.graph.dijkstra(campus_name)
    return jsonify(
        {
            "origin": campus_name,
            "distances_km": distances,
            "breadth_first": market.graph.breadth_first(campus_name),
            "depth_first": market.graph.depth_first(campus_name),
        }
    )


@app.route("/health")
def health():
    return jsonify({"status": "ok", "products": len(market.visible_products())})


@app.errorhandler(403)
def forbidden(_error):
    return render_template("error.html", code=403, message="Anda tidak memiliki izin."), 403


@app.errorhandler(404)
def not_found(_error):
    return render_template("error.html", code=404, message="Halaman atau barang tidak ditemukan."), 404


@app.errorhandler(413)
def payload_too_large(_error):
    return render_template("error.html", code=413, message="Ukuran permintaan terlalu besar."), 413


if __name__ == "__main__":
    app.run(debug=os.environ.get("FLASK_DEBUG") == "1")

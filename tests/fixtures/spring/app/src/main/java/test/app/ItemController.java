package test.app;

import java.util.List;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.PositiveOrZero;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** 상품 API (access log·OpenAPI 시험용) */
@RestController
@RequestMapping("/api/items")
public class ItemController {
    public record ItemRequest(@NotBlank String name, @PositiveOrZero int price) {}

    private final ItemRepository repo;
    public ItemController(ItemRepository repo) { this.repo = repo; }

    @GetMapping
    public List<Item> list(@RequestParam(defaultValue = "0") int page, @RequestParam(required = false) String q) { return repo.findAll(); }

    @GetMapping("/{id}")
    public ResponseEntity<Item> get(@PathVariable long id) {
        return repo.findById(id).map(ResponseEntity::ok).orElse(ResponseEntity.notFound().build());
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Item create(@Valid @RequestBody ItemRequest req) {
        Item i = new Item(); i.name = req.name(); i.price = req.price();
        return repo.save(i);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable long id) { repo.deleteById(id); }

    @GetMapping("/slow")
    public String slow(@RequestParam(defaultValue = "300") long ms) throws InterruptedException { Thread.sleep(ms); return "ok"; }

    @GetMapping("/boom")
    public String boom() { throw new IllegalStateException("boom"); }
}

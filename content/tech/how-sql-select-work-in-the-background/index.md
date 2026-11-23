---
date: "2025-08-12"
tags: ["tech", "sql", "postgres"]
authors:
    - name: Vibe (GLM 5.3)
      url: https://chat.mistral.ai
      role: Co-authored by
    - name: Fernando
      url: https://ferrybg.nl
---

# How SQL queries actually execute

When I help people with SQL, one thing always comes back: they wonder how SQL does things so well in the background, how the `where` sits at the end of the query and somehow the whole thing is still fast. The answer has two halves. There is a simple model of the order SQL clauses logically run in, and there is the pile of shortcuts a real engine applies on top of it. This post walks through both, with one small query as the running example.

## The simple model

SQL queries are typically seen as something magical, but understanding how they get executed behind the scenes helps you in debugging them. It also gives you a mental model that is good enough to build your own SQL-like engine. The SQL engine follows the following steps:

* Collect rows based on `from` and `join`s
* Filter the rows based on `where` and `on` clauses
* Group data via grouping functions
* Filter the rows based on having clauses
* Order the results
* Skip N rows and then emit N rows
* Run select expressions

![The logical order of a select query, from joins to select expressions](pipeline.svg "SQL clauses in the order the engine conceptually runs them")

That last step is worth staring at: the `select` list, the first thing you write, is the last thing the engine runs. Keep that in mind, it explains a few quirks later on.

Lets take a basic table structure

**Course:**

| id | name             | teacher_id |
|----|------------------|------------|
| 1  | Learning SQL     | 1          |
| 2  | Learning Coding  | 1          |
| 3  | History          | 1          |
| 4  | Learning history | 2          |

**Teacher:**

| id | name  |
|----|-------|
| 1  | Alice |
| 2  | Bob   |
| 3  | Carol |

## Breaking down a simple query

```sql
select teacher.name, coalesce(string_agg(course.name, ', '), 'no courses planned')
from teacher
left join course on teacher.id = course.teacher_id
where course.name like 'Learning%'
group by teacher.name
order by count(course.id)
```

Internally, the blocks of the above query become:

**Select list:**

* `teacher.name`
* `coalesce(<result #1>, 'no courses planned')`

**Tables:**

* `teacher`
* `course` (with filter `teacher.id = course.teacher_id`)

**Where:**

* `course.name like 'Learning%'`

**Grouping by:**

* `teacher.name`

**Grouping expressions:**

* `string_agg(course.name, ', ')`
* `count(course.id)`

## How the tables get manipulated step by step

Following our initial steps, we start by joining all tables together.

We start with `teacher`

| id | name  |
|----|-------|
| 1  | Alice |
| 2  | Bob   |
| 3  | Carol |

We now add the course table to this with the above filter. A left join can be seen as the following loop:

```typescript
const output = [];
for(const leftRow of left) {
  let matched = false;
  for (const rightRow of right) {
    if (matches(leftRow, rightRow)) {
      matched = true;
      output.push({
        leftRow,
        rightRow
      })
    }
  }
  if(!matched) {
    output.push({
      leftRow,
      rightRow: null
    })
  }
}
```

| teacher.id | teacher.name | course.id | course.name      | course.teacher_id |
|------------|--------------|-----------|------------------|-------------------|
| 1          | Alice        | 1         | Learning SQL     | 1                 |
| 1          | Alice        | 2         | Learning Coding  | 1                 |
| 1          | Alice        | 3         | History          | 1                 |
| 2          | Bob          | 4         | Learning history | 2                 |
| 3          | Carol        | null      | null             | null              |

Every teacher is kept, and Carol is kept with empty course columns because she has no matching course.

Next comes the `where` clause. Rows where `course.name` does not match `'Learning%'` are removed. `null` does not match a `like`, so Carol's row is dropped too:

| teacher.id | teacher.name | course.id | course.name      | course.teacher_id |
|------------|--------------|-----------|------------------|-------------------|
| 1          | Alice        | 1         | Learning SQL     | 1                 |
| 1          | Alice        | 2         | Learning Coding  | 1                 |
| 2          | Bob          | 4         | Learning history | 2                 |

Now the rows are grouped by `teacher.name`. Each group is collapsed into one row, and the grouping expressions are computed for each group:

| teacher.name | string_agg(course.name, ', ') | count(course.id) |
|--------------|-------------------------------|------------------|
| Alice        | Learning SQL, Learning Coding | 2                |
| Bob          | Learning history              | 1                |

There is no `having` clause, so all groups stay. The `order by` clause sorts the groups by their count, lowest first:

| teacher.name | string_agg(course.name, ', ') | count(course.id) |
|--------------|-------------------------------|------------------|
| Bob          | Learning history              | 1                |
| Alice        | Learning SQL, Learning Coding | 2                |

There is no `limit` or `offset`, so every row is emitted. The last step runs the select expressions on each row. The `coalesce` returns `'no courses planned'` when the aggregate is `null`, which does not happen here:

| teacher.name | coalesce(string_agg, 'no courses planned') |
|--------------|--------------------------------------------|
| Bob          | Learning history                           |
| Alice        | Learning SQL, Learning Coding              |

That is the final result. The engine never ran the `select` list until the very end, which is why an alias defined in `select` cannot be used in `where`, but can be used in `order by`.

## The simple model is a lie

The logical order above is what the result must look like, and it is the right model when you reason about what a query returns. It is just not what the engine actually does. Executing it literally would be correct but slow and memory hungry: join everything into wide intermediate rows first, then throw most of them away.

So between parsing the query and executing it, the engine runs a query optimiser. It takes the query, breaks it into the logical steps, and then searches for a physical plan: a different arrangement of the operations that is guaranteed to return the same rows, but cheaper. Same result is the only hard rule. Everything the optimiser does is reordering work that the semantics allow it to reorder.

The rest of this post covers the deviations that surprised me the most, all on the same teacher and course query. The examples are PostgreSQL flavored since that is the engine I had at hand, but the ideas apply to most engines.

## Where runs before the join

In the simple model, `where course.name like 'Learning%'` runs after the join. That means the engine would first build a row for every teacher and course pair, including the History rows and Carol's null row, only to remove most of them a step later. The optimiser spots that the filter only reads columns from `course`, so the course rows can be filtered before they ever reach the join:

| id | name             | teacher_id |
|----|------------------|------------|
| 1  | Learning SQL     | 1          |
| 2  | Learning Coding  | 1          |
| 4  | Learning history | 2          |

Joining teacher against only the survivors gives:

| teacher.id | teacher.name | course.id | course.name      | course.teacher_id |
|------------|--------------|-----------|------------------|-------------------|
| 1          | Alice        | 1         | Learning SQL     | 1                 |
| 1          | Alice        | 2         | Learning Coding  | 1                 |
| 2          | Bob          | 4         | Learning history | 2                 |
| 3          | Carol        | null      | null             | null              |

Carol still gets her null row from the left join, and the null still fails the like, so the final result is unchanged. But the History rows were never built at all. On a four row table that saves nothing, but on a million row table it is the difference between pushing millions of wide joined rows through the pipeline versus joining only the survivors: less memory, less copying, faster queries.

Asking PostgreSQL what it will actually do (with `explain`) shows both moves at once:

```sql
explain select teacher.name, coalesce(string_agg(course.name, ', '), 'no courses planned')
from teacher
left join course on teacher.id = course.teacher_id
where course.name like 'Learning%'
group by teacher.name
order by count(course.id)
```

```text title="explain output, abridged"
Sort
  Sort Key: (count(course.id))
  ->  HashAggregate
        Group Key: teacher.name
        ->  Hash Join
              Hash Cond: (teacher.id = course.teacher_id)
              ->  Seq Scan on teacher
              ->  Hash
                    ->  Seq Scan on course
                          Filter: ((name)::text ~~ 'Learning%'::text)
```

Two things stand out. The filter sits directly on the course scan, below the join, and PostgreSQL writes `~~` internally for `like`. And the join node says `Hash Join`, not `Hash Left Join`: our left join became an inner join somewhere along the way. That second move needs a bit of background.

## on versus where

First the easy part. `from teacher, course where teacher.id = course.teacher_id` is not a different kind of query: a comma between tables is a cross join, and the where does the matching. For inner joins, `on` and `where` are interchangeable, and the planner treats them as one big pile of filters it can shuffle freely ([PostgreSQL docs on joined tables](https://www.postgresql.org/docs/current/queries-table-expressions.html)).

Left joins are where the two genuinely diverge. The `on` clause only decides which rows match, while the `where` runs after the join, after unmatched left rows got their null extension. Moving our like filter from the where into the on clause therefore changes the result:

```sql
select teacher.name, coalesce(string_agg(course.name, ', '), 'no courses planned')
from teacher
left join course on teacher.id = course.teacher_id and course.name like 'Learning%'
group by teacher.name
order by count(course.id)
```

History no longer matches Alice's on clause, so it is never joined in instead of joined in and removed later, and Carol keeps her null row because nothing kills it anymore. Carol finally shows up, and the coalesce fires for the first time:

| teacher.name | courses                       | count(course.id) |
|--------------|-------------------------------|------------------|
| Carol        | no courses planned            | 0                |
| Bob          | Learning history              | 1                |
| Alice        | Learning SQL, Learning Coding | 2                |

Now the optimiser side of the same coin. An on condition on the right table only controls matching, so it is always safe to push into the right input: the plan keeps its `Hash Left Join`, with the like filter on the course scan. A where condition on the right table is much stronger: it also rejects null extended rows, because `null like 'Learning%'` is unknown, and a row the where can never keep does not need to exist. A where that rejects nulls proves the left join's special rows are all doomed, so the optimiser is allowed to convert the join to an inner join and drop the null row machinery entirely ([the PostgreSQL optimizer README](https://github.com/postgres/postgres/blob/master/src/backend/optimizer/README)). That is what happened in the explain output above, and it is also why the coalesce in the original query could never fire: the where turned the left join into an inner join before execution even started. Other engines do the same rewrite ([ClickHouse does it too](https://github.com/ClickHouse/ClickHouse/pull/120253)).

The moment the where stops rejecting nulls, the trick is gone:

```sql
where course.name is null or course.name like 'Learning%'
```

Now Carol's row can survive, so the join must stay a left join, and the where must run after it. The optimiser only ever has as much freedom as the semantics hand it, which is also why planners in general have less room to reorder outer joins than inner joins ([PostgreSQL docs on explicit join clauses](https://www.postgresql.org/docs/current/explicit-joins.html)).

## Rows are rarely rows

The simple model passes whole rows from step to step. Real engines keep intermediates as thin as they can get away with: references to rows instead of the rows themselves.

In PostgreSQL, an index scan does not even return rows. The B-tree returns tids, tiny (page, offset) pointers, and the actual heap rows are only fetched afterwards, for the entries that survive ([how index scans work in PostgreSQL](https://www.postgresql.org/docs/current/index-scanning.html)). If everything the query needs is already in the index and the visibility map says the pages are all visible, an index only scan answers the whole question without touching the table at all ([index only scans](https://www.postgresql.org/docs/current/indexes-index-only-scans.html)).

Column stores push the same idea much further, under the name late materialization. Filters and joins run over the narrow columns first and pass around selection vectors, lists of the row positions that are still alive, and the wide payload columns are only stitched back into real rows at the very end ([Abadi et al, Materialization Strategies in a Column-Oriented DBMS](https://dspace.mit.edu/bitstream/handle/1721.1/34929/MIT-CSAIL-TR-2006-078.pdf)).

The select list fits the same theme. Since the logical order already runs it last, the engine keeps intermediate rows down to the columns needed to filter, group and sort, and only computes the output expressions for the rows that make it all the way through. It is more code inside the engine, but it saves so much memory and cache pressure that it comes out faster.

## Indexes skip the scan

The last big deviation from the simple model: "collect rows based on from and joins" does not have to mean inspecting every row. Give course an index on name:

```sql
create index course_name_idx on course (name text_pattern_ops)
```

Because the pattern only has wildcards at the end, `like 'Learning%'` is a prefix search, and a prefix search is a range in a B-tree: from `Learning` up to, but not including, `Learninh`. Ask for the plan and the scan turns into a descent into the tree:

```text title="explain output, abridged"
->  Bitmap Heap Scan on course
      Recheck Cond: (name ~~ 'Learning%'::text)
      ->  Bitmap Index Scan on course_name_idx
            Index Cond: ((name >= 'Learning'::text) AND (name < 'Learninh'::text))
```

Yes, `Learninh`: the engine increments the last character to get the exclusive upper bound, the same trick you would use to page through a phone book. Two footnotes here. The index needs `text_pattern_ops` because with a non-C collation the sort order of the tree does not match character by character comparison, so a plain index cannot serve pattern ranges ([B-tree index docs](https://www.postgresql.org/docs/current/indexes-types.html)). And a pattern with a leading wildcard like `'%Learning'` cannot become a range at all, so that one stays a full scan unless you reach for the [pg_trgm extension](https://www.postgresql.org/docs/current/pgtrgm.html).

The scan and the filter have merged into a single step: instead of collect all rows, then filter, the index hands the engine exactly the matching tids, which the previous section already showed are just row references until they are needed. On this four row table the optimiser will happily pick a plain scan anyway, but on a big table it is the difference between touching a handful of pages and reading everything.

## Wrapping up

The simple model is the one to keep in your head for semantics: which clause sees which data, why a select alias is invisible to where, and why moving a filter between on and where changes the result. The physical plan is what makes it fast: filters pushed below joins, left joins collapsed to inner joins when the where allows it, row ids passed around instead of rows, and scans replaced by tree descents.

The two models meet in one rule: the optimiser may only deviate where the semantics let it. So when a query is stuck with a slow plan, it is usually fighting semantics somewhere, and knowing both models tells you which of the two you are arguing with.
